const {
  addAdminRoute,
} = require('./routes-helpers')

const {
  renderAdminPage,
  renderServerEditor,
} = require('../controllers/controllers-admin')

module.exports = function () {
  addAdminRoute('/admin/plugins/minecraft-integration', renderAdminPage)
  addAdminRoute('/admin/plugins/minecraft-integration/servers', renderAdminPage)
  addAdminRoute('/admin/plugins/minecraft-integration/server/:sid', renderServerEditor)
}
