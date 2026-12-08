const { SocketPlugins } = require('./nodebb')
const { getKey } = require('./utils')

const {
  init,
  addReadRoute,
} = require('./routes/routes-helpers')

// The route modules require routes-helpers, so they are loaded here and not
// from routes-helpers itself, which would be a circular require.
const admin = require('./routes/routes-admin')
const avatars = require('./routes/routes-avatars')
const chat = require('./routes/routes-chat')
const integration = require('./routes/routes-integration')
const players = require('./routes/routes-players')
const servers = require('./routes/routes-servers')
const users = require('./routes/routes-users')

const Controllers = require('./controllers')
const Config = require('./config')

const {
  eventGetPlayerVotes,
  PlayerVotes,
} = require('./sockets')

module.exports = function (app, middleware, router) {
  init(app, middleware, router)

  // Add routes
  admin()
  avatars()
  chat()
  integration()
  players()
  servers()
  users()

  // addReadRoute('server/:sid/settings', 'getSettings', getSettings)
  // addReadRoute('users/uid/:uid/prefix', 'getUserPrefix', getUserPrefix)

  addReadRoute('key', 'getKey', getKey)

  // addToAPI(Backend.getPlaytimes, 'getPlaytimes', 'playtimes')
  // addToAPI(Backend.getTopPlayersByPlaytimes, 'getTopPlayersByPlaytimes', 'playtimes/top')
  // addToAPI(Backend.getTopPlayersByPlaytimes, 'getTopPlayersByPlaytimes', 'playtimes/top/:show')

  // addToWriteAPI(Controllers.writeOfflinePlayers, 'writeOfflinePlayers', 'offlineplayers')
  // addToWriteAPI(Controllers.writeRanks, 'writeRanks', 'ranks')
  // addToWriteAPI(Controllers.writeRanksWithMembers, 'writeRanksWithMembers', 'ranks-with-members')

  // addToWriteAPI(API.register, 'commandRegister')

  // addToWriteAPI(PlayerVotes, 'PlayerVotes')

  // SocketPlugins.MinecraftIntegration.eventGetPlayerVotes = eventGetPlayerVotes
}
