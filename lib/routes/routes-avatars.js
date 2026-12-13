const { addAPIRoute } = require('./routes-helpers')

const {
  getAvatars,
  getAvatar,
  getPocketAvatar,
} = require('../controllers/controllers-avatars')

module.exports = function () {
  addAPIRoute('avatars', getAvatars)

  addAPIRoute('avatar/:name', getAvatar)
  addAPIRoute('avatar/:name/:size', getAvatar)

  addAPIRoute('pocketavatar/:name', getPocketAvatar)
  addAPIRoute('pocketavatar/:name/:size', getPocketAvatar)
}
