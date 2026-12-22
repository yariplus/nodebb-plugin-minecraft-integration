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

// TODO: Need to add more debug/verbose messages.

// Lets a Minecraft server write over HTTP, as the server its key belongs to.
// The same as writeSocket does for the socket events.
function writeAPI (req, res, next) {
  const { key } = req.body || {}

  if (!key) return res.status(401).json({ error: 'No API key.' })

  getSidUsingAPIKey(key, (err, sid) => {
    // Database errors are server-side, not a bad request.
    if (err && !err.invalidKey) return res.status(500).json({ error: '[[error:unknown]]' })
    if (err) return res.status(401).json({ error: err.disabledServer ? 'This server is disabled on the forum.' : 'Invalid API key.' })

    req.body.sid = sid

    // If event has a player id, trim it to Mojang's format.
    if (req.body.id) req.body.id = trimUUID(String(req.body.id)).toLowerCase()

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

  getSidUsingAPIKey(key, (err, sid) => {
    // Also for a server that is disabled: the Minecraft server's plugin knows
    // this text, and writes any other to its log each second.
    if (err) return next(new Error('Invalid API key.'))
    data.sid = sid

    // If event has a player id, trim it to Mojang's format.
    if (data.id) data.id = trimUUID(String(data.id)).toLowerCase()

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
  })
}

function sidFromSlug (req, res, next) {
  const slug = req.params.slug

  Logger.verbose(`Attempt to get server using slug from ${req.ip} to ${req.url}`)

  if (!slug) return next()
  if (parseInt(slug, 10) == slug) {
    req.params.sid = slug
    return next()
  }

  getSidFromSlug(slug, (err, sid) => {
    if (err) return next(err)

    // No server has this slug. The controller answers without a server id.
    if (!sid && sid !== 0) return next()

    req.params.sid = sid
    next()
  })
}

module.exports = { writeAPI, writeSocket, sidFromSlug, serverRoom, isServerRoom }
