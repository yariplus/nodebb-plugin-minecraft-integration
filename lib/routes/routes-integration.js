const { addGetRoute, addWriteRoute, addSocketRoute } = require('./routes-helpers')
const { register, link, unlink, keygen } = require('../controllers/controllers-integration')

module.exports = function () {
  addGetRoute('link/:key', link)
  addWriteRoute('keygen', 'keygen', keygen)
  addSocketRoute('unlink', unlink)
}
