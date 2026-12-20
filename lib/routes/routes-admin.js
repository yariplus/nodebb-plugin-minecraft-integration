const {
  addAdminRoute,
} = require('./routes-helpers')

const {
  renderAdminPage,
} = require('../controllers/controllers-admin')

module.exports = function () {
  addAdminRoute('/admin/plugins/minecraft-integration', renderAdminPage)
  addAdminRoute('/admin/plugins/minecraft-integration/servers', renderAdminPage)
}
