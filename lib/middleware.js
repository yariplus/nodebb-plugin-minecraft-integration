const crypto = require('crypto')

const { getSidUsingAPIKey, getSidFromSlug } = require('./servers')
const { db, nconf } = require('./nodebb')
const { trimUUID } = require('./utils')
const Logger = require('./logger')

// The room of the connections that write for a server. What is sent there,
// such as players' forum notifications, is for the server only, so the name
// can't be guessed: any signed-in user can join a room they can name, with
// NodeBB's meta.rooms.enter. It is made from the forum's secret, the same in
// every NodeBB process, so that a forum running several still reaches each
// server's connections from all of them.
//
// It is also made from the server's API key. A connection stays in the rooms
// it joined until it disconnects, so when an admin gives a server a new key,
// because the old one leaked, the connections that joined with the old key
// must stop getting the server's events at once: they are left in a room
// nothing is sent to any more.
let roomSecret = null

function getRoomSecret () {
  if (roomSecret) return roomSecret

  const secret = nconf && typeof nconf.get === 'function' ? nconf.get('secret') : null

  if (secret) {
    roomSecret = String(secret)
  } else {
    // Only one process can reach its servers' connections then.
    Logger.warn('The forum has no secret in its config: server rooms are named for this process only.')
    roomSecret = crypto.randomBytes(32).toString('hex')
  }

  return roomSecret
}

const keyTag = key => crypto.createHash('sha256').update(String(key || '')).digest('hex')

const serverRoom = (sid, key) => `mi_server_${sid}_${crypto.createHmac('sha256', getRoomSecret()).update(`mi_server_${sid}:${keyTag(key)}`).digest('hex').slice(0, 32)}`
const isServerRoom = room => /^mi_server_.+_[0-9a-f]{32}$/.test(room)

function joinServerRoom (socket, sid, key) {
  const room = serverRoom(sid, key)
  if (!socket || typeof socket.join !== 'function' || (socket.rooms && socket.rooms.has(room))) return

  // A connection writes for one server at a time.
  if (socket.rooms) socket.rooms.forEach(other => { if (isServerRoom(other)) socket.leave(other) })
  socket.join(room)
}

// NodeBB disconnects a connection that sends more than 100 events within ten
// seconds. A server sends some for each player who joins, quits or chats, and
// for all of its players at once when it stops, so one with many players comes
// over that. Of a connection that has shown a server's API key, only one event
// in fifty counts.
const EVENTS_PER_COUNT = 50
const counted = new WeakSet()

function countFewerEvents (socket) {
  if (counted.has(socket)) return
  counted.add(socket)

  // NodeBB's count, which it adds one to at each event, and sets to 0 when
  // the ten seconds are over.
  let calls = Number(socket.callsPerSecond) || 0
  Object.defineProperty(socket, 'callsPerSecond', {
    configurable: true,
    enumerable: true,
    get: () => calls,
    set: value => { calls = value > calls ? calls + (value - calls) / EVENTS_PER_COUNT : value },
  })
}

// A connection's events are handled in the order it sent them: a player who
// quit right after joining isn't online, and the last ranks sent are the
// newest. For each event NodeBB first looks up the connection's session, and
// writeSocket the server of its key, and the database can answer those in
// another order.
const arrivals = new WeakMap()

// NodeBB may not pass an event on, such as one of an expired session. Those
// after it wait this long for it.
const MAX_TURN_WAIT = 5000

// Notes an event that came. What it returns is called with how to handle the
// event, which is then done once all that came before it have been.
function takeTurn (socket) {
  const events = arrivals.get(socket) || []
  const event = { handle: null, late: false }
  arrivals.set(socket, events)
  events.push(event)

  const handleReady = () => { while (events.length && events[0].handle) events.shift().handle() }

  const timer = setTimeout(() => {
    event.late = true
    event.handle = () => {}
    handleReady()
  }, MAX_TURN_WAIT)
  timer.unref()

  return handle => {
    if (event.late) return handle()
    clearTimeout(timer)
    event.handle = handle
    handleReady()
  }
}

// The names of the events writeSocket handles, and the turns of those that
// came, by the data they came with.
const writeEvents = new Set()
const turns = new WeakMap()

// For each new connection: notes its events as they come, before NodeBB does
// anything with them.
function noteArrivals (socket) {
  socket.prependAny((event, data) => {
    if (writeEvents.has(event) && data && typeof data === 'object' && data.key) turns.set(data, takeTurn(socket))
  })
}

// If a write has a player id, trims it to Mojang's format. One that isn't
// text or a number is left out, as none was sent.
function trimId (data) {
  if (typeof data.id === 'string' || typeof data.id === 'number') {
    if (data.id) data.id = trimUUID(String(data.id)).toLowerCase()
  } else {
    delete data.id
  }
}

// TODO: Need to add more debug/verbose messages.

// Lets a Minecraft server write over HTTP, as the server its key belongs to.
// The same as writeSocket does for the socket events.
function writeAPI (req, res, next) {
  const { key } = req.body || {}

  if (!key) return res.status(401).json({ error: 'No API key.' })

  getSidUsingAPIKey(key, (err, sid) => {
    // Database errors are server-side, not a bad request.
    if (err && !err.invalidKey) return res.status(500).json({ error: 'Could not check the API key.' })
    if (err) return res.status(401).json({ error: err.disabledServer ? 'This server is disabled on the forum.' : 'Invalid API key.' })

    req.body.sid = sid

    trimId(req.body)

    delete req.body.key

    // Express answers an error the controller throws here.
    next()
  })
}

function writeSocket (socket, data, next) {
  if (!data) return next(new Error('No Data.'))

  const { key } = data

  if (!key) return next(new Error('No API key.'))

  // The key itself is never written to the log.
  Logger.debug(`Socket API connection attempt from ${socket.handshake.address}`)

  const whenInTurn = turns.get(data) || takeTurn(socket)

  getSidUsingAPIKey(key, (err, sid) => whenInTurn(() => {
    // Also for a server that is disabled: the Minecraft server's plugin knows
    // this text, and writes any other to its log each second.
    if (err) return next(new Error('Invalid API key.'))
    data.sid = sid

    trimId(data)
    countFewerEvents(socket)

    // Joins the server's room, so that the forum's events reach every
    // connection using the key, such as each proxy of a network.
    joinServerRoom(socket, sid, key)

    // Detach key from data response.
    delete data.key

    // Catch errors thrown by the controller so they don't crash the forum,
    // and make sure we only respond once.
    let answered = false
    const answer = (...args) => {
      if (answered) return
      answered = true
      next(...args)
    }

    try {
      this.method(data, answer)
    } catch (e) {
      Logger.error('A socket write failed:', e)
      answer(e)
    }
  }))
}

function sidFromSlug (req, res, next) {
  const slug = req.params.slug

  Logger.verbose(`Attempt to get server using slug from ${req.ip} to ${req.url}`)

  if (!slug) return next()

  getSidFromSlug(slug, (err, sid) => {
    if (err) return next(err)

    // A slug may be a number too, so a server's id is only looked at when no
    // server has the slug. Without either, the controller answers without a
    // server id.
    if (sid || sid === 0) req.params.sid = sid
    else if (/^\d+$/.test(slug)) req.params.sid = slug

    next()
  })
}

module.exports = { writeAPI, writeSocket, writeEvents, noteArrivals, sidFromSlug, serverRoom, isServerRoom }
