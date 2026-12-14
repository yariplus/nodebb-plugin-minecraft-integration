const { addAPIRoute } = require('./routes-helpers')

const {
  getAvatars,
  getAvatar,
  getDefaultAvatar,
  getServerAvatar,
  getHeadStyle,
  getPocketAvatarData,
  getPocketAvatar,
} = require('../controllers/controllers-avatars')

module.exports = function () {
  addAPIRoute('avatars', getAvatars)

  addAPIRoute('avatar/:name', getAvatar)
  addAPIRoute('avatar/:name/:size', getAvatar)
  addAPIRoute('default-avatar', getDefaultAvatar)

  addAPIRoute('sid/:sid/avatar/:name', getServerAvatar)
  addAPIRoute('sid/:sid/avatar/:name/:size', getServerAvatar)

  ;['helmavatar', 'head', 'helmhead'].forEach(style => {
    addAPIRoute(`${style}/:name`, getHeadStyle(style))
    addAPIRoute(`${style}/:name/:size`, getHeadStyle(style))
  })

  addAPIRoute('pocketavatar/:name', getPocketAvatarData)
  addAPIRoute('pocketavatar/:name/:size', getPocketAvatar)
}
