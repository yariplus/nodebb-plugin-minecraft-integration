const {
  addPageRoute,
  addServerPageRoute,
  addWriteRoute,
} = require('./routes-helpers')

const {
  list,
  status,
  backendStatus,
  getstatus,
  pings,
  icon,
  plugins,
  join,
  quit,
  stop,
  ping,
} = require('../controllers/controllers-servers')

module.exports = function () {
  addServerPageRoute('servers', list)

  addServerPageRoute('', getstatus)
  addServerPageRoute('status', getstatus)
  addServerPageRoute('pings', pings)
  addServerPageRoute('pings/:last', pings)
  addServerPageRoute('icon', icon)
  addServerPageRoute('plugins', plugins)

  addWriteRoute('sid/join', 'join', join)
  addWriteRoute('sid/quit', 'quit', quit)
  addWriteRoute('sid/ping', 'ping', ping)
  addWriteRoute('sid/status', 'status', status)
  addWriteRoute('sid/stop', 'stop', stop)
  addWriteRoute('sid/backend-status', 'backendStatus', backendStatus)
}
