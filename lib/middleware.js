const { getSidUsingAPIKey, getSidFromSlug } = require('./servers')
const { db } = require('./nodebb')
const { trimUUID } = require('./utils')
const Logger = require('./logger')

// TODO: Need to add more debug/verbose messages.

// Lets a Minecraft server write over HTTP, as the server its key belongs to.
// The same as writeSocket does for the socket events.
function writeAPI (req, res, next) {
  const { key } = req.body || {}

  if (!key) return res.status(401).json({ error: 'No API key.' })

  getSidUsingAPIKey(key, (err, sid) => {
    if (err) return res.status(401).json({ error: 'Invalid API key.' })

    req.body.sid = sid

    // If event has a player id, trim it to Mojang's format.
    if (req.body.id) req.body.id = trimUUID(String(req.body.id))

    delete req.body.key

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
    if (data.id) data.id = trimUUID(data.id)

    // Set the socket.id so that we can send events back to the server.
    db.setObjectField(`mi:server:${data.sid}:config`, 'socketid', socket.id)

    // Detach key from data response.
    delete data.key

    this.method(data, next)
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

module.exports = { writeAPI, writeSocket, sidFromSlug }
