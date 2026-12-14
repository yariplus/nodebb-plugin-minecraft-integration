// Updater Model
// Check status of servers and cached items.

const { async, nconf, db, pubsub } = require('./nodebb')
const { setServerStatus, getServersConfig, getServerStatus, setServerPlayers } = require('./servers')
const { clearOldAvatars } = require('./avatars')
const { clearOldSkins } = require('./skins')
const { sendStatusToUsers } = require('./sockets')
const { getName, trimUUID } = require('./utils')
const ServerListPing = require('./serverlistping')

const Config = require('./config')
const Logger = require('./logger')

let scheduler

// Servers already reported as not connected.
const disconnected = new Set()

const Updater = module.exports = { }

let uuidsNeedingUpdates = []

// TODO: Not sure what this was supposed to do.
Updater.updateUuids = uuids => {
  if (!Array.isArray(uuids)) return

  for (const i in uuids) {
    if (uuidsNeedingUpdates.indexOf(uuids[i]) === -1) {
      uuidsNeedingUpdates.push(uuids[i])
    }
  }
}
function updatePlayers () {
  async.each(uuidsNeedingUpdates, (id, next) => {
    const key = `yuuid:${id}`

    // Get the name from Mojang.
    getName(id, (err, name) => {
      // Return if db error.
      if (err) return next(err)

      // Update the player object.
      db.setObjectField(key, 'name', name)
      db.setObjectField(key, 'lastupdate', Date.now())

      // Update player name cache.
      db.set(`mi:name:${name}`, id)
      db.expire(`mi:name:${name}`, Config.getPlayerExpiry())

      // Sort by last update.
      db.isSortedSetMember('yuuid:sorted', id, (err, isMember) => {
        if (!err && !isMember) db.sortedSetAdd('yuuid:sorted', Date.now(), id)
      })

      // Add to playtime cache.
      db.isSortedSetMember('yuuid:playtime', id, (err, isMember) => {
        if (!err && !isMember) db.sortedSetAdd('yuuid:playtime', 0, id)
      })

      next()
    })
  }, () => {
    uuidsNeedingUpdates = []
  })
}

pubsub.on('meta:reload', () => {
  if (scheduler) clearTimeout(scheduler)
})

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

  // Remove old avatars from cache.
  clearOldAvatars()
  clearOldSkins(Date.now() - Config.getAvatarExpiry() * 1000, err => { if (err) Logger.error('Could not remove old skins:', err) })

  getServersConfig((err, configs) => {
    if (err) return Logger.error('Could not read the server configs:', err)

    configs.forEach(config => {
      let { sid, name } = config

      getServerStatus(sid, (err, status) => {
        if (err) return Logger.error(`[[mi:log_status_error, ${Logger.arg(name)}]]`, err)

        // If it has been over 1:30 since the last status event, the server is down or non-responsive.
        if (updateTime - (parseInt(status.timestamp, 10) || 0) > 90 * 1000) {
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
      })
    })
  })

  // Update players. ???
  // I think this was for a name cache,
  // not really needed, we can cache on-demand.
  updatePlayers()

  // Schedule next update.
  Updater.init()
}

// Asks a server that is not connected for its status the way the game's
// server list does. Shows it as offline if it does not answer.
function pingStatus (sid, config, timestamp) {
  ServerListPing.ping(config.address, (err, response) => {
    if (err) {
      Logger.verbose(`Server List Ping to ${config.address} failed: ${err.message}`)
      return resetStatus(sid, timestamp)
    }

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
    async.waterfall([
      async.apply(setServerStatus, sid, status, timestamp),
      async.apply(setServerPlayers, sid, [], timestamp),
      async.apply(getServerStatus, sid),
    ], (err, status) => {
      if (err) return Logger.error('Could not store the pinged status:', err)
      sendStatusToUsers(status)
    })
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
  ], (err, status) => sendStatusToUsers(status))
}
