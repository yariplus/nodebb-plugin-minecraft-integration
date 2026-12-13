const { addPageRoute, addFormRoute, addWriteRoute, addWriteSocketRoute, addSocketRoute } = require('./routes-helpers')
const { register: commandRegister } = require('../controllers/controllers-registration')
const { register, link, confirmLink, unlink, setPrimary, keygen } = require('../controllers/controllers-integration')

module.exports = function () {
  // The confirmation page for a "/link" key, and its Confirm button.
  addPageRoute('link/:key', link)
  addFormRoute('link/:key', confirmLink)
  addWriteRoute('keygen', 'keygen', keygen)
  addSocketRoute('unlink', unlink)
  addSocketRoute('setPrimary', setPrimary)

  // The "/register <player key>" command sent by the Minecraft server.
  addWriteSocketRoute('commandRegister', commandRegister)
}
