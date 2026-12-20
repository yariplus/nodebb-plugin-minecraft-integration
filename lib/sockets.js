const { async, SocketIO } = require('./nodebb')
const Config = require('./config')
const Logger = require('./logger')

const {
  getUserFromName,
} = require('./users')

const { noop } = require('./utils')
const { serverRoom } = require('./middleware')

// Every connection of a server: each proxy of a network that shares its
// API key gets what is sent, and shows it to its own players.
function getMinecraftSocket (data, next) {
  next(null, SocketIO.in(serverRoom(data.sid)))
}

// Everyone viewing the forum, signed in or not: NodeBB puts guests' sockets
// in online_guests, not online_users. What is sent here is public anyway.
const VISITOR_ROOMS = ['online_users', 'online_guests']
const toVisitors = () => SocketIO.in(VISITOR_ROOMS)

function sendPingToUsers (ping, next) {
  toVisitors().emit('mi.ping', ping)
}

function sendStatusToUsers (status, next) {
  toVisitors().emit('mi.status', status)
}

function sendPlayerJoinToUsers (player, next) {
  toVisitors().emit('mi.PlayerJoin', player)
  if (next) next()
}

function sendPlayerQuitToUsers (player, next) {
  toVisitors().emit('mi.PlayerQuit', player)
  if (next) next()
}

function sendPlayerChatToUsers (chat, next) {
  toVisitors().emit('mi.PlayerChat', chat)
}

function sendTimeToUsers (timeData, next) {
  toVisitors().emit('mi.time', timeData)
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
  VISITOR_ROOMS,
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
