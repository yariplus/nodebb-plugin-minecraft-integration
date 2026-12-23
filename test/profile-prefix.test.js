// "Show prefixes" adds the primary player's prefix to profile pages, through
// the hook NodeBB 4 fires for them (#236).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const h = require('./helpers/harness')()

const Hooks = h.load('lib/hooks')

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

test('plugin.json registers the hook NodeBB 4 fires', () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(h.dir, 'plugin.json'), 'utf8'))
  const hooks = plugin.hooks.map(hook => hook.hook)

  assert(hooks.includes('filter:helpers.getUserDataByUserSlug'))
  assert(!hooks.includes('filter:user.account'))
})

test('the profile data gets the prefix when prefixes are shown', async () => {
  h.db.sortedSetAdd('uid:5:yuuids', 1, A)
  h.db.setObject(`yuuid:${A}`, { name: 'Alice', prefix: '&c[Admin]' })
  await h.tick()

  h.settings.showPrefixes = 0
  let data = await Hooks.filter.helpers.getUserDataByUserSlug({ userData: { uid: 5 } })
  assert.strictEqual(data.userData.prefix, undefined)

  h.settings.showPrefixes = 1
  data = await Hooks.filter.helpers.getUserDataByUserSlug({ userData: { uid: 5 } })
  assert.match(data.userData.prefix, /&lsqb;Admin&rsqb;/)
})

test('a profile field named prefix that an admin made is left as it is', async t => {
  h.settings.showPrefixes = 1
  h.db.sortedSetAdd('user-custom-fields', 0, 'prefix')
  t.after(() => h.db.sortedSetRemove('user-custom-fields', 'prefix'))
  await h.tick()

  const data = await Hooks.filter.helpers.getUserDataByUserSlug({ userData: { uid: 5, prefix: 'Dr.' } })
  assert.strictEqual(data.userData.prefix, 'Dr.')
})
