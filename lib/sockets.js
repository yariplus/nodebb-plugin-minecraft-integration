const { async, SocketIO } = require('./nodebb')
const Config = require('./config')
const Logger = require('./logger')

const {
  getUserFromName,
} = require('./users')

const {
  getServerConfig,
} = require('./servers')

const { noop } = require('./utils')

// Gets the socket of the passed in Server ID if it is connected.
function getMinecraftSocket (data, next) {
  const { sid } = data

  getServerConfig(sid, (err, config) => {
    if (err) return next(err)

    const { socketid } = config

    if (!socketid) return next(new Error(`getMinecraftSocket(): Server ID ${sid} does not have a socket connection`))

    next(null, SocketIO.in(socketid))
  })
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

function sendRewardToServer (rewardData, next) {
  // TODO: Send a Reward object to the server.
}

function eventGetPlayerVotes (socket, data, next) {
  next = next || noop
  getMinecraftSocket(data, (err, socket) => {
    if (err) return next(err)

    socket.emit('eventGetPlayerVotes', data)
  })
}

function PlayerVotes (data, next) {
  next = next || noop

  Logger.debug('Got PlayerVotes', data)

  // Assert parameters.
  if (!(data && data.name && data.votes)) return next()

  const name = data.name, votes = data.votes, sid = data.sid

  // TODO
  getUserFromName(name, (err, user) => {
    if (err) Logger.error('Could not find the user for a vote:', err)
    if (user) {
      SocketIO.in(`uid_${user.uid}`).emit('mi.PlayerVotes', votes)
    }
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
  sendRewardToServer,
  eventGetPlayerVotes,
  PlayerVotes,
}
