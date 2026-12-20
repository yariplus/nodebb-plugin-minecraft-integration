const { addPageRoute, addFormRoute, addWriteRoute, addSocketRoute } = require('./routes-helpers')
const { link, confirmLink, unlink, setPrimary, keygen } = require('../controllers/controllers-integration')

module.exports = function () {
  // The confirmation page for a "/link" key, and its Confirm button.
  addPageRoute('link/:key', link)
  addFormRoute('link/:key', confirmLink)
  addWriteRoute('keygen', 'keygen', keygen)
  addSocketRoute('unlink', unlink)
  addSocketRoute('setPrimary', setPrimary)
}
