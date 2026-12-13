const { addPageRoute, addSocketRoute } = require('./routes-helpers')

const {
  player,
  user,
} = require('../controllers/controllers-players')

module.exports = function () {
  addPageRoute('players/name/:name', player)
  addPageRoute('players/uuid/:id', player)
  addPageRoute('players/uid/:uid', user)

  //addSocketRoute(API.getPlayerPrefix, 'getPlayerPrefix', 'players/name/:name/prefix')
}
