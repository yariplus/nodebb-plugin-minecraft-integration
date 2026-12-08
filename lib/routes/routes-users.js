const { async, db, User } = require('../nodebb')

const Config = require('../config')
const Updater = require('../updater')
const Utils = require('../utils')

const {
  addPageRoute,
  addProfileRoute,
  addWriteRoute,
} = require('./routes-helpers')

const {
  users,
  user,
  profile,
  ranks,
  chat,
} = require('../controllers/controllers-users')

const { register } = require('../users')

module.exports = function () {
  addProfileRoute('minecraft', profile)

  addPageRoute('ranks', ranks)
  addPageRoute('chat', chat)

  addPageRoute('users', users)
  addPageRoute('users/uuid/:id', user)
  addPageRoute('users/name/:name', user)
}
