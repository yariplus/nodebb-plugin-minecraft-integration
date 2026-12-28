// The settings page in the ACP, which NodeBB opens to anyone with admin:settings.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

h.stubs['./src/user'] = { isAdministrator: async uid => uid === 1 }
h.stubs['./src/controllers/helpers'] = { notAllowed: (req, res) => { res.refused = true } }

const { renderAdminPage } = h.load('lib/controllers/controllers-admin')

test('only administrators can open the settings page', async () => {
  const open = async uid => {
    const res = { render: template => { res.template = template } }
    await renderAdminPage({ uid }, res)
    return res
  }

  assert.strictEqual((await open(1)).template, 'admin/plugins/minecraft-integration')

  const other = await open(2)
  assert.strictEqual(other.refused, true)
  assert.strictEqual(other.template, undefined)
})
