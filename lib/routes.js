const { SocketPlugins } = require('./nodebb')
const { getKey } = require('./utils')

const {
  init,
  addReadRoute,
  addSocketRoute,
} = require('./routes/routes-helpers')
const { getPlaceholdersSocket } = require('./placeholders')
const { recordClick } = require('./votes')
const { getGraph } = require('./widgets/graphs')

// The route modules require routes-helpers, so they are loaded here and not
// from routes-helpers itself, which would be a circular require.
const admin = require('./routes/routes-admin')
const avatars = require('./routes/routes-avatars')
const chat = require('./routes/routes-chat')
const integration = require('./routes/routes-integration')
const players = require('./routes/routes-players')
const ranks = require('./routes/routes-ranks')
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
  ranks()
  servers()
  users()

  // addReadRoute('server/:sid/settings', 'getSettings', getSettings)
  // addReadRoute('users/uid/:uid/prefix', 'getUserPrefix', getUserPrefix)

  addReadRoute('key', 'getKey', getKey)

  // The newest values of the placeholders in a page's posts.
  addSocketRoute('getPlaceholders', getPlaceholdersSocket)

  // A click on a vote list widget's Vote button.
  addSocketRoute('voteClick', recordClick)

  // A line graph redrawn for another range, or with the newest readings.
  addSocketRoute('getGraph', getGraph)

  // addToAPI(Backend.getPlaytimes, 'getPlaytimes', 'playtimes')
  // addToAPI(Backend.getTopPlayersByPlaytimes, 'getTopPlayersByPlaytimes', 'playtimes/top')
  // addToAPI(Backend.getTopPlayersByPlaytimes, 'getTopPlayersByPlaytimes', 'playtimes/top/:show')

  // addToWriteAPI(Controllers.writeOfflinePlayers, 'writeOfflinePlayers', 'offlineplayers')

  // addToWriteAPI(PlayerVotes, 'PlayerVotes')

  // SocketPlugins.MinecraftIntegration.eventGetPlayerVotes = eventGetPlayerVotes
}
