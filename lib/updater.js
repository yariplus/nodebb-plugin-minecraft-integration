// Updater Model
// Check status of servers and cached items.

const { async, nconf, pubsub } = require('./nodebb')
const { setServerStatus, getServersConfig, getServerStatus, setServerPlayers } = require('./servers')
const { clearOldAvatars, AVATAR_RETENTION } = require('./avatars')
const { clearOldSkins } = require('./skins')
const { sendStatusToUsers } = require('./sockets')

const Logger = require('./logger')

let scheduler

const Updater = module.exports = { }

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

  // Remove the avatars and skins that no page has shown in a long time.
  clearOldAvatars()
  clearOldSkins(Date.now() - AVATAR_RETENTION, err => { if (err) Logger.error('Could not remove old skins:', err) })

  getServersConfig((err, configs) => {
    configs.forEach(config => {
      let { sid, name } = config

      getServerStatus(sid, (err, status) => {
        if (err) return Logger.error(`[[mi:log_status_error, ${Logger.arg(name)}]]`)
        if (!status) return Logger.verbose(`[[mi:log_no_status, ${Logger.arg(name)}]]`)

        // If it has been over 1:30 since the last status event, the server is down or non-responsive.
        if (!status.timestamp || (updateTime - parseInt(status.timestamp, 10)  > 90 * 1000)) {
          Logger.warn(`[[mi:log_not_connected, ${Logger.arg(config.name)}]]`)
          Logger.warn('[[mi:log_not_connected_url]]')
          Logger.warn('[[mi:log_not_connected_key]]')
          return resetStatus(sid, updateTime)
        }
      })
    })
  })

  // Schedule next update.
  Updater.init()
}

function resetStatus (sid, timestamp) {
  let status = { sid, timestamp }

  async.waterfall([
    async.apply(setServerStatus, sid, status, timestamp),
    async.apply(setServerPlayers, sid, [], timestamp),
    async.apply(getServerStatus, sid),
  ], (err, status) => sendStatusToUsers(status))
}
