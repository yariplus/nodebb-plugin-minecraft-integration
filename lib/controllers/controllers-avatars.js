const {
  getPocketAvatarBase,
  getAvatarBase,
  getAvatarEntries,
  DEFAULT_MARK,
} = require('../avatars')

const { getServerAvatarSource } = require('../servers')

const { getHead } = require('../skins')

const { db } = require('../nodebb')
const Config = require('../config')

// The stored avatars: [{name, source, base64}]
function getAvatars (req, res) {
  getAvatarEntries((err, entries) => {
    if (err) return res.status(500).json({ error: err.message })

    Promise.all(entries.map(entry => db.get(`mi:avatar:${entry.member}`))).then(
      bases => res.json(entries.map((entry, i) => ({ name: entry.name, source: entry.source, base64: bases[i] === DEFAULT_MARK ? Config.getDefaultAvatar().toString('base64') : bases[i] })).filter(avatar => avatar.base64)),
      err => res.status(500).json({ error: err.message })
    )
  })
}

// avatar/:name/:size
// From the forum's own avatar source.
function getAvatar (req, res) {
  sendAvatar(res, req.params.name, null)
}

// sid/:sid/avatar/:name/:size
// From the server's avatar source, or the forum's own if it has none set.
function getServerAvatar (req, res) {
  getServerAvatarSource(req.params.sid, (err, source) => {
    if (err) return res.status(404).end()

    sendAvatar(res, req.params.name, source)
  })
}

function sendAvatar (res, name, source) {
  getAvatarBase(name, source, (err, avatar) => {
    // The default avatar stands in for one that could not be fetched.
    const buffer = !err && avatar && avatar.buffer ? avatar.buffer : Config.getDefaultAvatar()

    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': buffer.length,
    })
    res.end(buffer)
  })
}

// helmavatar/:name/:size, head/:name/:size, helmhead/:name/:size
// Drawn from the player's skin. :size is the width in pixels, 8 to 512.
const getHeadStyle = style => (req, res) => {
  const { name, size } = req.params

  if (size !== undefined && !/^\d{1,4}$/.test(size)) return res.status(404).end()

  getHead(name, style, size || Config.settings.get('avatarVariables.size') || 32, (err, buffer) => {
    // The default avatar stands in for a head that could not be drawn.
    buffer = !err && buffer ? buffer : Config.getDefaultAvatar()

    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': buffer.length,
    })
    res.end(buffer)
  })
}

function getPocketAvatar (req, res) {
  let { name, size } = req.params

  size = parseInt(size, 10) || 64

  getPocketAvatarBase(name, (err, avatar) => {
    // TODO
    res.json(err ? err : avatar)
  })
}

module.exports = {
  getServerAvatar,
  getHeadStyle,
  getAvatars,
  getAvatar,
  getPocketAvatar,
}
