const { ensureServerAvatars } = require('../avatars')

function render (data, callback) {
  // Pocket avatars are sent by the Minecraft server, not fetched.
  if (data.pocket) return callback(null, data)

  ensureServerAvatars(data.sid, (data.players || []).map(player => player.name), () => callback(null, data))
}

module.exports = { render }
