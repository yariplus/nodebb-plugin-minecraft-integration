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

// An avatar that was never stored is waited for this long. After that the
// default avatar is sent, and the browser is told not to keep it.
const AVATAR_WAIT = 4000

function sendPicture (res, buffer, keep) {
  if (res.headersSent) return

  const headers = {
    'Content-Type': 'image/png',
    'Content-Length': buffer.length,
  }

  if (!keep) headers['Cache-Control'] = 'no-store'

  res.writeHead(200, headers)
  res.end(buffer)
}

// Pages that show avatars store them before they are sent, so this is
// normally a read of the stored avatar.
function sendAvatar (res, name, source) {
  const timer = setTimeout(() => sendPicture(res, Config.getDefaultAvatar(), false), AVATAR_WAIT)

  getAvatarBase(name, source, (err, avatar) => {
    clearTimeout(timer)

    // The default avatar stands in for one that could not be fetched.
    if (err || !avatar || !avatar.buffer) return sendPicture(res, Config.getDefaultAvatar(), false)

    sendPicture(res, avatar.buffer, true)
  })
}

// helmavatar/:name/:size, head/:name/:size, helmhead/:name/:size
// Drawn from the player's skin. :size is the width in pixels, 8 to 512.
const getHeadStyle = style => (req, res) => {
  const { name, size } = req.params

  if (size !== undefined && !/^\d{1,4}$/.test(size)) return res.status(404).end()

  const timer = setTimeout(() => sendPicture(res, Config.getDefaultAvatar(), false), AVATAR_WAIT)

  getHead(name, style, size || Config.settings.get('avatarVariables.size') || 32, (err, buffer) => {
    clearTimeout(timer)

    // The default avatar stands in for a head that could not be drawn.
    if (err || !buffer) return sendPicture(res, Config.getDefaultAvatar(), false)

    sendPicture(res, buffer, true)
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
