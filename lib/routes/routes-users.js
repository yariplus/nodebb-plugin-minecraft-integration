const { addAPIRoute, addProfileRoute, addSocketRoute } = require('./routes-helpers')

const { users, user, playerUsers, profile } = require('../controllers/controllers-users')

module.exports = function () {
  addProfileRoute('minecraft', profile)

  // Data only. There is no page for these.
  addAPIRoute('users', users)
  addAPIRoute('users/uuid/:id', user)
  addAPIRoute('users/name/:name', user)

  // For the widgets' avatars.
  addSocketRoute('getPlayerUsers', playerUsers)
}
