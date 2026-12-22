const { async, SocketIO } = require('./nodebb')
const Config = require('./config')
const Logger = require('./logger')

const { noop, escapeHTML, parseFormatCodes, stripFormatCodes } = require('./utils')
const { serverRoom } = require('./middleware')

// Every connection of a server: each proxy of a network that shares its
// API key gets what is sent, and shows it to its own players. Only those
// that joined with the server's current key: a server that is turned off,
// deleted or has no key gets nothing.
function getMinecraftSocket (data, next) {
  // Required here: servers.js loads modules that load this one.
  const { getServerConfig, isServerDisabled } = require('./servers')

  getServerConfig(data.sid, (err, config) => {
    if (err) return next(err)
    if (!config || !config.APIKey || isServerDisabled(config)) return next(new Error(`Server ${data.sid} takes no events.`))

    next(null, SocketIO.in(serverRoom(data.sid, config.APIKey)))
  })
}

// Everyone viewing the forum, signed in or not: NodeBB puts guests' sockets
// in online_guests, not online_users. What is sent here is public anyway.
const VISITOR_ROOMS = ['online_users', 'online_guests']
const toVisitors = () => SocketIO.in(VISITOR_ROOMS)

function sendPingToUsers (ping, next) {
  toVisitors().emit('mi.ping', ping)
}

// A server's status goes to everyone viewing the forum, at most once every
// STATUS_INTERVAL for each server: a server sends one a minute, and each
// proxy and backend of a network its own. One that sends more often, such
// as with a leaked API key, can't make every visitor download each one: at
// the end of the interval the status is read again and sent. One kept until
// then would undo, on the pages, the joins and quits sent meanwhile.
const STATUS_INTERVAL = 2000
const statusSends = new Map()

// For tests: the interval, in milliseconds.
const throttle = { interval: STATUS_INTERVAL }

// What the pages use of a status. The icon has an address of its own. The
// MOTD is sent as HTML too, as the status widgets show it: with its format
// codes shown, or without them.
// A server turned off or deleted in the ACP is offline, and nothing of it is
// sent.
const forVisitors = status => {
  if (status.disabled) return { sid: status.sid, disabled: true, isServerOnline: false, source: '', players: [], onlinePlayers: 0, maxPlayers: 0, servers: [], placeholders: {} }

  const sent = { ...status, motdHTML: parseFormatCodes(status.motd), motdPlainHTML: escapeHTML(stripFormatCodes(status.motd)) }
  delete sent.icon
  return sent
}

function sendStatusToUsers (status, next) {
  if (!status) return

  const sid = String(status.sid)
  const send = statusSends.get(sid) || { last: 0, timer: null, deleted: null }
  statusSends.set(sid, send)

  const wait = send.last + throttle.interval - Date.now()

  if (wait <= 0 && !send.timer) {
    send.last = Date.now()
    return toVisitors().emit('mi.status', forVisitors(status))
  }

  // Of a server that was just deleted: there is nothing to read again.
  if (status.disabled) send.deleted = status
  if (send.timer) return

  send.timer = setTimeout(() => {
    // Required here: servers.js loads modules that load this one.
    const { getServerStatus, inServerOrder } = require('./servers')

    // In order with the joins and quits, which are sent when stored.
    inServerOrder(status.sid, next => {
      send.timer = null
      send.last = Date.now()

      getServerStatus(status.sid, (err, newest) => {
        const { deleted } = send
        send.deleted = null
        if (newest || (err && err.noServer && deleted)) toVisitors().emit('mi.status', forVisitors(newest || deleted))
        next()
      })
    }, noop)
  }, Math.max(wait, 0))
  if (send.timer.unref) send.timer.unref()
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

module.exports = {
  VISITOR_ROOMS,
  STATUS_INTERVAL,
  throttle,
  forVisitors,
  getMinecraftSocket,
  sendPingToUsers,
  sendStatusToUsers,
  sendPlayerJoinToUsers,
  sendPlayerQuitToUsers,
  sendPlayerChatToUsers,
  sendTimeToUsers,
  sendWebChatToServer,
}
