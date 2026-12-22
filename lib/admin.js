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
  getServerStatus,
} = require('./servers')
const { sendStatusToUsers } = require('./sockets')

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
const { inOrderAsync } = require('./in-order')
const { clip } = require('./utils')
const { changedFields, mergeLines } = require('./form-changes')

const LOG_LEVELS = ['none', 'error', 'warn', 'info', 'verbose', 'debug']
const flag = value => (value === true || value === 1 || value === '1' || value === 'on') ? 'on' : 'off'
const color = value => (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) ? value : '#000000'

// The values the ACP's Settings tab sends, checked, as they are stored.
function cleanSettings (input) {
  input = input && typeof input === 'object' ? input : {}

  const out = {}

  out.avatarCDN = Object.prototype.hasOwnProperty.call(Config.cdns, input.avatarCDN) ? input.avatarCDN : 'mojang'
  out.showDisplayNames = flag(input.showDisplayNames)
  out.showPrefixes = flag(input.showPrefixes)
  out.requireLink = flag(input.requireLink)
  out.gameNotifications = flag(input.gameNotifications)
  out.allowSharedPlayers = flag(input.allowSharedPlayers)
  out.useDefaultColors = flag(input.useDefaultColors)

  const max = parseInt(input.maxPlayersPerUser, 10)
  out.maxPlayersPerUser = String(max > 0 ? Math.min(max, 1000) : 0)

  const delay = parseFloat(input.webChatDelay)
  out.webChatDelay = String(delay >= 0 ? Math.min(delay, 3600) : 3)

  out.logLevel = LOG_LEVELS.includes(input.logLevel) ? input.logLevel : 'info'

  out.defaultColorMOTD = color(input.defaultColorMOTD)
  out.defaultColorLabels = color(input.defaultColorLabels)
  out.defaultColorText = color(input.defaultColorText)

  // Forum groups the servers may link, one name a line: see linked-groups.js.
  // Names are compared without case there, so each is kept once.
  const groups = new Map()
  if (typeof input.linkableGroups === 'string') {
    input.linkableGroups.split(/\r?\n/).map(name => clip(name.trim(), 255)).filter(Boolean)
      .forEach(name => { if (!groups.has(name.toLowerCase())) groups.set(name.toLowerCase(), name) })
  }
  out.linkableGroups = [...groups.values()].slice(0, 200).join('\n')

  // Checked again where it is used, see Config.getDefaultAvatar.
  out.defaultAvatar = typeof input.defaultAvatar === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(input.defaultAvatar) ? input.defaultAvatar : ''

  // The size and style of the chosen source, see Config.getAvatarVariables.
  // Not in the form while the fields of another source are loaded.
  if (input.avatarSize !== undefined) {
    const size = parseInt(input.avatarSize, 10)
    out.avatarSize = String(size > 0 ? Math.min(size, 512) : 32)
  }
  if (input.avatarStyle !== undefined) out.avatarStyle = typeof input.avatarStyle === 'string' ? clip(input.avatarStyle, 64) : ''

  return out
}

// For the Settings tab's form, which NodeBB's settings module loads and
// saves with these instead of admin.settings.get and set, so that what is
// saved is checked first.
function getSettings (data, next) {
  Config.getFields().then(values => next(null, values), next)
}

// data: {hash, values}. Settings the tab does not show, such as
// avatarExpiry, are kept. values.loaded has the settings the form was filled
// with, as JSON: only what was changed in the form is saved.
async function saveChangedSettings (values) {
  const sent = cleanSettings(values)

  let loaded = null
  try { loaded = JSON.parse(values.loaded) } catch (e) {}
  if (!loaded || typeof loaded !== 'object') return await Config.saveFields(sent)

  loaded = cleanSettings(loaded)
  const changed = changedFields(loaded, sent)

  // Lines are added and removed: a renamed group changes its own, see
  // linked-groups.js.
  if (changed.linkableGroups !== undefined) {
    const stored = cleanSettings(await Config.getFields()).linkableGroups
    changed.linkableGroups = cleanSettings({ linkableGroups: mergeLines(stored, loaded.linkableGroups, sent.linkableGroups) }).linkableGroups
  }

  await Config.saveFields(changed)
}

function saveSettings (data, next) {
  if (!data || !data.values || typeof data.values !== 'object') return next(new Error('[[error:invalid-data]]'))

  inOrderAsync('settings', () => saveChangedSettings(data.values)).then(() => {
    Config.logSettings()
    next()
  }, next)
}

function init () {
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

  addAdminSocket('getSettings', getSettings)
  addAdminSocket('saveSettings', saveSettings)
  // The pages that show the server follow the change at once.
  addAdminSocket('setServerConfig', (data, next) => setServerConfig(data, (err, saved) => {
    if (err) return next(err)

    getServerStatus(saved.sid, (err, status) => { if (!err) sendStatusToUsers(status) })
    next(null, saved)
  }))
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
  addAdminSocket('deleteServer', (data, next) => deleteServer(data, err => {
    if (!err) sendStatusToUsers({ sid: parseInt(data.sid, 10), disabled: true })
    next(err)
  }))

  // Whether each server is connected, for the server list.
  addAdminSocket('getServersState', (data, next) => {
    getAllServersStatus((err, statuses) => {
      if (err) return next(err)
      next(null, statuses.map(serverState))
    })
  })
  addAdminSocket('getAvatarCDN', Config.getAvatarCDN)
  // The forum groups servers asked to link that the settings don't list.
  addAdminSocket('getRefusedGroups', (data, next) => require('./linked-groups').getRefusedGroups(data, next))
  addAdminSocket('getVoteClicks', getClicks)
}

// What the ACP shows about a server's connection.
function serverState (status) {
  return {
    sid: status.sid,
    disabled: !!status.disabled,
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

module.exports = { init, buildAdminHeader, cleanSettings, getSettings, saveSettings }
