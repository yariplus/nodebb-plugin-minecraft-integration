const { addAPIRoute, addPageRoute } = require('./routes-helpers')

const {
  player,
  seen,
  user,
} = require('../controllers/controllers-players')

module.exports = function () {
  addPageRoute('players/name/:name', player)
  addPageRoute('players/uuid/:id', player)
  addPageRoute('players/uid/:uid', user)

  // Data only. There is no page for it.
  addAPIRoute('players/seen/:time', seen)
}
