// Updater Model
// Check status of servers and cached items.

const { async, nconf } = require('./nodebb')
const { setServerStatus, getServersConfig, getServerStatus, setServerPlayers, addServerLatency, isServerDisabled } = require('./servers')
const { clearOldAvatars, AVATAR_RETENTION } = require('./avatars')
const { clearOldSkins } = require('./skins')
const { sendStatusToUsers } = require('./sockets')
const { pruneSeenNames } = require('./players')
const { trimUUID } = require('./utils')
const ServerListPing = require('./serverlistping')

const Logger = require('./logger')

let scheduler

// Servers already reported as not connected.
const disconnected = new Set()

const Updater = module.exports = { }

Updater.init = () => {
  // If this is a re-init, clear any previous timer.
  if (scheduler) clearTimeout(scheduler)

  // Only start on primary node.
  if (!nconf.get('runJobs')) return
  scheduler = setTimeout(Updater.updateServers, 60000)
}

Updater.updateServers = () => {
  // Get the current minute in milliseconds.
  let updateTime = Math.floor(Date.now() / 60000) * 60000

  // Remove the avatars and skins that no page has shown in a long time.
  clearOldAvatars()
  clearOldSkins(Date.now() - AVATAR_RETENTION, err => { if (err) Logger.error('Could not remove old skins:', err) })
  pruneSeenNames().catch(err => Logger.error('Could not remove the names of players not seen in a long time:', err))

  getServersConfig((err, configs) => {
    if (err) return Logger.error('Could not read the server configs:', err)

    configs.forEach(config => {
      let { sid, name } = config

      // Neither pinged nor warned about.
      if (isServerDisabled(config)) return disconnected.delete(sid)

      getServerStatus(sid, (err, status) => {
        if (err) return Logger.error(`[[mi:log_status_error, ${Logger.arg(name)}]]`, err)

        if (!isConnected(status)) {
          // Said once when the server stops sending, not every minute after.
          if (!disconnected.has(sid)) {
            disconnected.add(sid)
            Logger.warn(`[[mi:log_not_connected, ${Logger.arg(name)}]]`)
            Logger.warn('[[mi:log_not_connected_url]]')
            Logger.warn('[[mi:log_not_connected_key]]')
            Logger.warn('[[mi:log_not_connected_check]]')
          }

          // Off only when unchecked in the server's settings.
          if (String(config.listPing) === '0') return resetStatus(sid, updateTime)
          return pingStatus(sid, config, updateTime)
        }

        if (disconnected.delete(sid)) Logger.info(`[[mi:log_connected, ${Logger.arg(name)}]]`)

        // Connected, so only the time it takes to answer is wanted.
        if (String(config.listPing) !== '0') pingLatency(sid, config, updateTime)
      })
    })
  })

  // Schedule next update.
  Updater.init()
}

// Whether the server's plugin has sent something in the last minute and a
// half. Its status alone doesn't tell: that comes each 1200 game ticks, which
// is a minute only while the server keeps up. A ping comes each 20 ticks.
function isConnected (status) {
  const heard = Math.max(parseInt(status.lastPing, 10) || 0, parseInt(status.timestamp, 10) || 0)
  return Date.now() - heard <= 90 * 1000
}

// Calls back only if the server is still there and still not connected. A
// Server List Ping can take seconds, and the server may have connected and
// sent its status meanwhile, which must not be replaced.
function ifNotConnected (sid, next) {
  getServerStatus(sid, (err, status) => {
    if (err) return Logger.verbose(`Server ${sid} is no longer there:`, err.message)
    if (!isConnected(status)) next()
  })
}

// Asks a server that is not connected for its status the way the game's
// server list does. Shows it as offline if it does not answer.
function pingStatus (sid, config, timestamp) {
  ServerListPing.ping(config.address, (err, response, latency) => {
    if (err) {
      Logger.verbose(`Server List Ping to ${config.address} failed: ${err.message}`)
      return ifNotConnected(sid, () => resetStatus(sid, timestamp))
    }

    addServerLatency(sid, timestamp, latency)

    const pinged = ServerListPing.toStatus(response)
    const status = {
      sid,
      source: 'ping',
      pingedAt: Date.now(),
      version: pinged.version,
      motd: pinged.motd,
      onlinePlayers: pinged.onlinePlayers,
      maxPlayers: pinged.maxPlayers,
      players: JSON.stringify(pinged.players.map(player => ({ name: player.name, id: trimUUID(player.id) }))),
      icon: pinged.icon,
    }

    // No timestamp, so the server still counts as not connected.
    ifNotConnected(sid, () => async.waterfall([
      async.apply(setServerStatus, sid, status, timestamp),
      async.apply(setServerPlayers, sid, [], timestamp),
      async.apply(getServerStatus, sid),
    ], (err, status) => {
      if (err) return Logger.error('Could not store the pinged status:', err)
      sendStatusToUsers(status)
    }))
  })
}

// For the latency graph. A server that does not answer is left out of it.
function pingLatency (sid, config, timestamp) {
  ServerListPing.ping(config.address, (err, response, latency) => {
    if (err) return Logger.verbose(`Server List Ping to ${config.address} failed: ${err.message}`)
    addServerLatency(sid, timestamp, latency)
  })
}

// Clears the status of a server that has stopped sending, and records a ping
// with no players for the graphs. The status is left without a timestamp, so
// the server still counts as not connected until it sends one itself.
function resetStatus (sid, timestamp) {
  let status = { sid }

  async.waterfall([
    async.apply(setServerStatus, sid, status, timestamp),
    async.apply(setServerPlayers, sid, [], timestamp),
    async.apply(getServerStatus, sid),
  ], (err, status) => {
    if (err) return Logger.error('Could not reset the status:', err)
    sendStatusToUsers(status)
  })
}
