const {
  getPocketAvatarBase,
  getAvatarBase,
  getAvatarList,
} = require('../avatars')

const { db } = require('../nodebb')
const Config = require('../config')

// The stored avatars: [{name, base64}]
function getAvatars (req, res) {
  getAvatarList((err, names) => {
    if (err) return res.status(500).json({ error: err.message })

    Promise.all(names.map(name => db.get(`mi:avatar:${name}`))).then(
      bases => res.json(names.map((name, i) => ({ name, base64: bases[i] })).filter(avatar => avatar.base64)),
      err => res.status(500).json({ error: err.message })
    )
  })
}

// avatar/:name/:size
function getAvatar (req, res) {
  const { name } = req.params

  getAvatarBase(name, (err, avatar) => {
    // Steve stands in for an avatar that could not be fetched.
    const buffer = !err && avatar && avatar.buffer ? avatar.buffer : Config.steveBuffer

    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': buffer.length,
    })
    res.end(buffer)
  })
}

function getHelmAvatar (req, res) {
  res.status(404).end()
}

function getHead (req, res) {
  res.status(404).end()
}

function getHelmHead (req, res) {
  res.status(404).end()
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
  getAvatars,
  getAvatar,
  getHelmAvatar,
  getHead,
  getHelmHead,
  getPocketAvatar,
}
