// import './lib/analytics'

const {
  db,
  nconf,
} = require('./lib/nodebb')

const Admin = require('./lib/admin')
const Config = require('./lib/config')
const { getKey } = require('./lib/utils')
const Updater = require('./lib/updater')
const Routes = require('./lib/routes')

const fs = require('fs')
const path = require('path')

const Widgets = require('./lib/widgets')
const Hooks = require('./lib/hooks')

function load (params, next) {
  const { app, middleware, router } = params

  app.set('json spaces', 4)

  Routes(app, middleware, router)
  Admin.init()
  Config.init()
  Widgets.init(app)

  // Add a default server.
  db.getObject('mi:server:0:config', (err, config) => {
    if (err) return next(err)

    config = config || {}
    config.name = config.name || 'A Minecraft Server'
    config.address = config.address || `${nconf.get('url')}:25565`
    config.APIKey = config.APIKey || getKey()
    config.hidePlugins = config.hidePlugins || '0'

    db.setObject('mi:server:0:config', config)
    db.sortedSetAdd('mi:servers', Date.now(), '0')

    setTimeout(Config.logSettings, 5000)
    setTimeout(Updater.updateServers, 10000)

    next()
  })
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
