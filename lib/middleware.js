const { getSidUsingAPIKey, getSidFromSlug } = require('./servers')
const { db } = require('./nodebb')
const { trimUUID } = require('./utils')
const Logger = require('./logger')

// The room of the connections that write for a server.
const serverRoom = sid => `mi_server_${sid}`

function joinServerRoom (socket, sid) {
  const room = serverRoom(sid)
  if (!socket || typeof socket.join !== 'function' || (socket.rooms && socket.rooms.has(room))) return

  // A connection writes for one server at a time.
  if (socket.rooms) socket.rooms.forEach(other => { if (other.startsWith('mi_server_')) socket.leave(other) })
  socket.join(room)
}

// TODO: Need to add more debug/verbose messages.

// Lets a Minecraft server write over HTTP, as the server its key belongs to.
// The same as writeSocket does for the socket events.
function writeAPI (req, res, next) {
  const { key } = req.body || {}

  if (!key) return res.status(401).json({ error: 'No API key.' })

  getSidUsingAPIKey(key, (err, sid) => {
    // A database error is not the client's fault.
    if (err && !err.invalidKey) return res.status(500).json({ error: '[[error:unknown]]' })
    if (err) return res.status(401).json({ error: 'Invalid API key.' })

    req.body.sid = sid

    // If event has a player id, trim it to Mojang's format.
    if (req.body.id) req.body.id = trimUUID(String(req.body.id))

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
    if (err) return next(new Error('Invalid API key.'))
    data.sid = sid

    // If event has a player id, trim it to Mojang's format.
    if (data.id) data.id = trimUUID(String(data.id))

    // Joins the server's room, so that the forum's events reach every
    // connection using the key, such as each proxy of a network.
    joinServerRoom(socket, sid)

    // Detach key from data response.
    delete data.key

    // An error thrown by the controller is answered, instead of stopping
    // the forum. The answer is given once.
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

module.exports = { writeAPI, writeSocket, sidFromSlug, serverRoom }
