// TODO: Move to controllers.

const {
  deleteAvatar,
  listAvatars,
  refreshAvatar,
  resetAvatars,
} = require('./avatars')

const {
  deleteServer,
  getServersConfig,
  getAllServersStatus,
} = require('./servers')

const {
  setServerConfig,
} = require('./controllers/controllers-admin')

const {
  deletePlayer,
  listPlayers,
  refreshPlayer,
  unlinkUser,
} = require('./players')

const { getClicks } = require('./votes')
const { getLinkedUsers } = require('./users')

const {
  SocketAdmin,
  winston,
} = require('./nodebb')

const Config = require('./config')
const { preview: previewWidget } = require('./widgets')

function init () {
  // Settings
  SocketAdmin.settings.syncMinecraftIntegration = () => {
    Config.settings.sync(() => {
      Config.logSettings()
    })
  }

  SocketAdmin.settings.resetMinecraftIntegration = () => {
    Config.settings.reset(Config.logSettings)
  }

  // ACP
  SocketAdmin.MinecraftIntegration = { }

  function addAdminSocket (name, func) {
    SocketAdmin.MinecraftIntegration[name] = (socket, data, next) => {
      func(data, (err, data) => {
        if (err) winston.error(err)
        next(err, data)
      })
    }
  }

  // Needs the caller's uid, so it is not added with addAdminSocket.
  SocketAdmin.MinecraftIntegration.previewWidget = (socket, data, next) => previewWidget(data, socket.uid, next)

  addAdminSocket('setServerConfig', setServerConfig)
  addAdminSocket('getServersConfig', getServersConfig)
  addAdminSocket('getAvatars', listAvatars)
  addAdminSocket('deleteAvatar', deleteAvatar)
  addAdminSocket('refreshAvatar', refreshAvatar)
  addAdminSocket('resetAvatars', resetAvatars)
  addAdminSocket('getUsers', (data, next) => getLinkedUsers({count: 100}, next))
  addAdminSocket('deleteUser', unlinkUser)
  addAdminSocket('getPlayers', listPlayers)
  addAdminSocket('refreshPlayer', refreshPlayer)
  addAdminSocket('deletePlayer', deletePlayer)
  addAdminSocket('deleteServer', deleteServer)

  // Whether each server is connected, for the server list.
  addAdminSocket('getServersState', (data, next) => {
    getAllServersStatus((err, statuses) => {
      if (err) return next(err)
      next(null, statuses.map(serverState))
    })
  })
  addAdminSocket('getAvatarCDN', Config.getAvatarCDN)
  addAdminSocket('getVoteClicks', getClicks)
}

// What the ACP shows about a server's connection.
function serverState (status) {
  return {
    sid: status.sid,
    isServerOnline: !!status.isServerOnline,
    source: status.source || (status.isServerOnline ? 'plugin' : ''),
    onlinePlayers: status.onlinePlayers || 0,
    maxPlayers: status.maxPlayers || 0,
    timestamp: parseInt(status.timestamp, 10) || 0,
  }
}

function buildAdminHeader (custom_header, next) {
  custom_header.plugins.push({
    'route': '/plugins/minecraft-integration',
    'icon': 'fa-cube',
    'name': 'Minecraft Integration'
  })

  return next(null, custom_header)
}

module.exports = { init, buildAdminHeader }
