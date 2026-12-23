const { addAPIRoute, addPageRoute, canViewUsers } = require('./routes-helpers')

const {
  player,
  seen,
  user,
} = require('../controllers/controllers-players')

module.exports = function () {
  // As the users/* routes, these follow the privilege to view users.
  addPageRoute('players/name/:name', [canViewUsers], player)
  addPageRoute('players/uuid/:id', [canViewUsers], player)
  addPageRoute('players/uid/:uid', [canViewUsers], user)

  // Data only. There is no page for it.
  addAPIRoute('players/seen/:time', [canViewUsers], seen)
}
