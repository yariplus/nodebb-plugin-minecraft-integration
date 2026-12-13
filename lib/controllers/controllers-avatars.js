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

// keep: false for the default avatar sent in place of one that is not
// stored yet, so that the browser asks again.
function sendPicture (res, buffer, keep) {
  const headers = {
    'Content-Type': 'image/png',
    'Content-Length': buffer.length,
  }

  if (!keep) headers['Cache-Control'] = 'no-store'

  res.writeHead(200, headers)
  res.end(buffer)
}

// A read of the stored avatar. Pages that show avatars start fetching them
// before they are sent.
function sendAvatar (res, name, source) {
  getAvatarBase(name, source, (err, avatar) => {
    // The default avatar stands in for one that is not stored.
    if (err || !avatar || !avatar.buffer) return sendPicture(res, Config.getDefaultAvatar(), false)

    sendPicture(res, avatar.buffer, true)
  })
}

// helmavatar/:name/:size, head/:name/:size, helmhead/:name/:size
// Drawn from the player's skin. :size is the width in pixels, 8 to 512.
const getHeadStyle = style => (req, res) => {
  const { name, size } = req.params

  if (size !== undefined && !/^\d{1,4}$/.test(size)) return res.status(404).end()

  getHead(name, style, size || Config.settings.get('avatarVariables.size') || 32, (err, buffer) => {
    // The default avatar stands in for a head that is not stored or could not be drawn.
    if (err || !buffer) return sendPicture(res, Config.getDefaultAvatar(), false)

    sendPicture(res, buffer, true)
  })
}

// pocketavatar/:name
// {base, modified}: the face drawn from the skin a pocket server sent, as
// base64. The default avatar if it sent none.
function getPocketAvatarData (req, res) {
  getPocketAvatarBase(req.params.name, (err, avatar) => {
    if (err) return res.json({ base: Config.getDefaultAvatar().toString('base64'), modified: null })

    res.json({ base: avatar.base, modified: avatar.modified })
  })
}

// pocketavatar/:name/:size
// The same as a PNG image, :size ignored, as for avatar/:name/:size. The
// default avatar, not to be kept, if the server sent no skin.
function getPocketAvatar (req, res) {
  getPocketAvatarBase(req.params.name, (err, avatar) => {
    if (err) return sendPicture(res, Config.getDefaultAvatar(), false)

    sendPicture(res, Buffer.from(avatar.base, 'base64'), true)
  })
}

module.exports = {
  getServerAvatar,
  getHeadStyle,
  getAvatars,
  getAvatar,
  getPocketAvatarData,
  getPocketAvatar,
}
