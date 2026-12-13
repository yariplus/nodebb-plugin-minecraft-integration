const { addProfileRoute } = require('./routes-helpers')

const { profile } = require('../controllers/controllers-users')

module.exports = function () {
  addProfileRoute('minecraft', profile)
}
