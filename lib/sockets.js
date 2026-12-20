const { async, SocketIO } = require('./nodebb')
const Config = require('./config')
const Logger = require('./logger')

const { noop } = require('./utils')
const { serverRoom } = require('./middleware')

// Every connection of a server: each proxy of a network that shares its
// API key gets what is sent, and shows it to its own players.
function getMinecraftSocket (data, next) {
  next(null, SocketIO.in(serverRoom(data.sid)))
}

function sendPingToUsers (ping, next) {
  SocketIO.in('online_users').emit('mi.ping', ping)
}

function sendStatusToUsers (status, next) {
  SocketIO.in('online_users').emit('mi.status', status)
}

function sendPlayerJoinToUsers (player, next) {
  SocketIO.in('online_users').emit('mi.PlayerJoin', player)
  if (next) next()
}

function sendPlayerQuitToUsers (player, next) {
  SocketIO.in('online_users').emit('mi.PlayerQuit', player)
  if (next) next()
}

function sendPlayerChatToUsers (chat, next) {
  SocketIO.in('online_users').emit('mi.PlayerChat', chat)
}

function sendTimeToUsers (timeData, next) {
  SocketIO.in('online_users').emit('mi.time', timeData)
}

function sendWebChatToServer (data, next) {
  next = next || noop
  const { chat } = data

  getMinecraftSocket(data, (err, socket) => {
    if (err) return next(err)

    socket.emit('eventWebChat', chat)
  })
}

module.exports = {
  getMinecraftSocket,
  sendPingToUsers,
  sendStatusToUsers,
  sendPlayerJoinToUsers,
  sendPlayerQuitToUsers,
  sendPlayerChatToUsers,
  sendTimeToUsers,
  sendWebChatToServer,
}
