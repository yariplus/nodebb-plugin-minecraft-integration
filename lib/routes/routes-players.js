const { addPageRoute, addSocketRoute } = require('./routes-helpers')

const {
  player,
  seen,
  user,
} = require('../controllers/controllers-players')

module.exports = function () {
  addPageRoute('players/seen/:time', seen)
  addPageRoute('players/name/:name', player)
  addPageRoute('players/uuid/:id', player)
  addPageRoute('players/uid/:uid', user)

  //addSocketRoute(API.getPlayerPrefix, 'getPlayerPrefix', 'players/name/:name/prefix')
}
