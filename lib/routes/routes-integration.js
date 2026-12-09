const { addGetRoute, addWriteRoute, addWriteSocketRoute, addSocketRoute } = require('./routes-helpers')
const { register: commandRegister } = require('../controllers/controllers-registration')
const { register, link, unlink, keygen } = require('../controllers/controllers-integration')

module.exports = function () {
  addGetRoute('link/:key', link)
  addWriteRoute('keygen', 'keygen', keygen)
  addSocketRoute('unlink', unlink)

  // The "/register <player key>" command sent by the Minecraft server.
  addWriteSocketRoute('commandRegister', commandRegister)
}
