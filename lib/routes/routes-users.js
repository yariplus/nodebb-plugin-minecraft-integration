const { addAPIRoute, addProfileRoute } = require('./routes-helpers')

const { users, user, profile } = require('../controllers/controllers-users')

module.exports = function () {
  addProfileRoute('minecraft', profile)

  // Data only. There is no page for these.
  addAPIRoute('users', users)
  addAPIRoute('users/uuid/:id', user)
  addAPIRoute('users/name/:name', user)
}
