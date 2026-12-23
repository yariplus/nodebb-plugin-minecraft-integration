// import './lib/analytics'

const {
  db,
  nconf,
} = require('./lib/nodebb')

const Admin = require('./lib/admin')
const Config = require('./lib/config')
const { getKey } = require('./lib/utils')
const Updater = require('./lib/updater')
const Servers = require('./lib/servers')
const Players = require('./lib/players')
const LinkedGroups = require('./lib/linked-groups')
const { convertOldData } = require('./lib/old-data')
const Logger = require('./lib/logger')
const Routes = require('./lib/routes')
const Privileges = require('./lib/privileges')

const fs = require('fs')
const path = require('path')

const Widgets = require('./lib/widgets')
const Hooks = require('./lib/hooks')

// The forum's hostname with the default Minecraft port.
function defaultAddress () {
  let hostname = 'localhost'

  try {
    hostname = new URL(nconf.get('url')).hostname
  } catch (err) {}

  return `${hostname}:25565`
}

function load (params, next) {
  const { app, middleware, router } = params

  Routes(app, middleware, router)
  Admin.init()
  Widgets.init(app)
  Privileges.init()

  Config.init().then(() => addDefaultServer(next), next)
}

// Adds a default server to a forum that has none. One that was deleted is
// not added again while other servers exist.
function addDefaultServer (next) {
  db.sortedSetCard('mi:servers', (err, count) => {
    if (err) return next(err)

    db.getObject('mi:server:0:config', (err, config) => {
      if (err) return next(err)

      const seed = !count
      if (!seed && !config) return started(next)

      const stored = { ...(config || {}) }
      config = config || {}
      config.name = config.name || 'A Minecraft Server'
      // The default used to be the forum's whole url with a port added, such as
      // "http://localhost:4567:25565". Replace that too.
      const badDefault = `${nconf.get('url')}:25565`
      if (!config.address || config.address === badDefault) config.address = defaultAddress()
      config.APIKey = config.APIKey || getKey()
      config.hidePlugins = config.hidePlugins || '0'

      const changed = Object.keys(config).some(key => config[key] !== stored[key])

      const tasks = []
      if (changed) tasks.push(db.setObject('mi:server:0:config', config))
      if (seed) tasks.push(db.sortedSetAdd('mi:servers', Date.now(), '0'))

      Promise.all(tasks).then(() => started(next), next)
    })
  })
}

function started (next) {
  setTimeout(Config.logSettings, 5000)
  // Only the process that runs the forum's jobs updates the servers and
  // removes or repairs, once, in the background, data that older versions
  // left behind.
  if (nconf.get('runJobs')) {
    LinkedGroups.forgetUntrustedServers()
    convertOldData(err => err && Logger.error('The data of older versions could not be converted:', err))
    setTimeout(Updater.updateServers, 10000)
    setTimeout(prunePlayerData, 120000)
    setTimeout(() => Servers.removeStaleData(err => err && Logger.error('Stale data could not be removed:', err)), 60000)
    setTimeout(() => Players.repairLinks(err => err && Logger.error('The links of older versions could not be repaired:', err)), 15000)
  }

  next()
}

// At the start, and once a day.
async function prunePlayerData () {
  await Players.pruneSeenNames().catch(err => Logger.error('The names of players not seen in a long time could not be removed:', err))
  await Players.prunePlayers().catch(err => Logger.error('Players not seen in a long time could not be removed:', err))
  setTimeout(prunePlayerData, 24 * 60 * 60 * 1000).unref()
}

// Modify Templates
function onNodeBBReady () {
  
}

module.exports = {
  Widgets,
  Hooks,
  load,
  onNodeBBReady,
}
