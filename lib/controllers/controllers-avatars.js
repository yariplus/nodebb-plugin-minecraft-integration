const {
  getPocketAvatarBase,
  getAvatarBase,
  listAvatars,
} = require('../avatars')

const { getServerAvatarSource } = require('../servers')

const { getHead } = require('../skins')

const Config = require('../config')

// GET avatars?page=1
// The stored avatars, 50 to a page: [{name, source, base64}]
const AVATARS_PER_PAGE = 50

function getAvatars (req, res) {
  const page = parseInt(req.query.page, 10) > 0 ? parseInt(req.query.page, 10) : 1

  listAvatars({ start: (page - 1) * AVATARS_PER_PAGE, count: AVATARS_PER_PAGE }, (err, avatars) => {
    if (err) return res.status(500).json({ error: err.message })

    res.json(avatars.map(({ name, source, base64 }) => ({ name, source, base64 })))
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

// default-avatar
// The default avatar, for a player whose name is not known.
function getDefaultAvatar (req, res) {
  sendPicture(res, Config.getDefaultAvatar(), false)
}

// A read of the stored avatar. Pages that show avatars start fetching them
// before they are sent.
function sendAvatar (res, name, source) {
  getAvatarBase(name, source, (err, avatar) => {
    // Fall back to the default avatar if none is stored yet.
    if (err || !avatar || !avatar.buffer) return sendPicture(res, Config.getDefaultAvatar(), false)

    sendPicture(res, avatar.buffer, true)
  })
}

// helmavatar/:name/:size, head/:name/:size, helmhead/:name/:size
// Drawn from the player's skin. :size is the width in pixels, one of
// 16, 24, 32, 48, 64, 128 and 256; other sizes get the next one up.
const getHeadStyle = style => (req, res) => {
  const { name, size } = req.params

  if (size !== undefined && !/^\d{1,4}$/.test(size)) return res.status(404).end()

  getHead(name, style, size || Config.getAvatarVariables().size, (err, buffer) => {
    // Fall back to the default avatar if the head isn't stored or couldn't be
    // drawn, or too many are waiting to be.
    if (err || !buffer) return sendPicture(res, Config.getDefaultAvatar(), false)

    sendPicture(res, buffer, true)
  }, req.ip)
}

// pocketavatar/:name
// {base, modified}: the face drawn from the skin a pocket server sent, as
// base64. The default avatar if it sent none.
function getPocketAvatarData (req, res) {
  getPocketAvatarBase(req.params.name, (err, avatar) => {
    if (err) return res.json({ base: Config.getDefaultAvatar().toString('base64'), modified: null })

    res.json({ base: avatar.base, modified: avatar.modified })
  }, req.ip)
}

// pocketavatar/:name/:size
// The same as a PNG image, :size ignored, as for avatar/:name/:size. The
// default avatar, not to be kept, if the server sent no skin.
function getPocketAvatar (req, res) {
  getPocketAvatarBase(req.params.name, (err, avatar) => {
    if (err) return sendPicture(res, Config.getDefaultAvatar(), false)

    sendPicture(res, Buffer.from(avatar.base, 'base64'), true)
  }, req.ip)
}

module.exports = {
  getServerAvatar,
  getHeadStyle,
  getAvatars,
  getAvatar,
  getDefaultAvatar,
  getPocketAvatarData,
  getPocketAvatar,
}
