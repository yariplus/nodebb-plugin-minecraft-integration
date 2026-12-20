// The account page lists each linked player's prefix, play time and when it
// was last seen (#223).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db, stubs } = h

// NodeBB promisifies its account helpers: they take a callback too.
stubs['./src/controllers/accounts/helpers'] = {
  getUserDataByUserSlug: (slug, uid, query, next) => setImmediate(next, null, slug === 'alice' ? { uid: 1, username: 'alice', userslug: 'alice', isSelf: true } : null),
}
stubs['./src/user'] = { getSettings: async () => ({ userLang: 'en-GB' }) }
stubs['./src/privileges'] = {}

const Users = h.load('lib/controllers/controllers-users')

const NOTCH = '069a79f444e94726a5befca90e38aaf5'
const JEB = '853c80ef3c3749fdaa49938b674adae6'

const render = slug => new Promise((resolve, reject) => {
  Users.profile({ params: { userslug: slug }, query: {}, uid: 1 }, {
    render: (template, data) => resolve({ template, data }),
    redirect: url => resolve({ redirect: url }),
  }, reject)
})

test('shows the stored prefix, play time and last seen time', async () => {
  const seen = Date.UTC(2026, 0, 2, 3, 4, 5)

  db.sortedSetAdd('uid:1:yuuids', [1, 2], [NOTCH, JEB])
  db.setObject(`mi:profile:${NOTCH}`, { id: NOTCH, name: 'Notch' })
  db.setObject(`mi:profile:${JEB}`, { id: JEB, name: 'jeb_' })
  db.setObject(`yuuid:${NOTCH}`, { name: 'Notch', prefix: '§c[Admin] <b>', playtime: String(3 * 3600000 + 5 * 60000) })
  db.setObject(`yuuid:${JEB}`, { name: 'jeb_' })
  db.sortedSetAdd('mi:players:seen', seen, NOTCH)
  db.setObjectField('user:1', 'yuuid', NOTCH)
  await h.tick()

  const { template, data } = await render('alice')
  assert.strictEqual(template, 'account/minecraft')

  const notch = data.players.find(player => player.name === 'Notch')
  const jeb = data.players.find(player => player.name === 'jeb_')

  assert(notch.prefix.includes('[Admin] &lt;b&gt;') && notch.prefix.includes('<span'))
  assert.strictEqual(notch.playtime, '3 hours, 5 minutes')
  assert.strictEqual(notch.lastonline, new Date(seen).toISOString())
  assert.deepStrictEqual([jeb.prefix, jeb.playtime, jeb.lastonline], ['', '', ''])
  assert(data.showPrefix && data.showPlaytime && data.showLastOnline)
  assert.strictEqual(data.title, '[[mi:account_title, alice]]')

  // The prefix is printed as the HTML it was made into, and the account
  // header and menu are imported.
  benchpress.registerHelper('tx', key => key)
  const source = fs.readFileSync(path.join(h.dir, 'public/templates/account/minecraft.tpl'), 'utf8')
  assert(source.includes('<!-- IMPORT partials/account/header.tpl -->') && source.includes('<!-- IMPORT partials/account/footer.tpl -->'))
  const html = await benchpress.compileRender(source, { config: { relative_path: '' }, ...data })
  assert(html.includes(`<span class="mi-prefix">${notch.prefix}</span>`))
  assert(html.includes(`<span class="timeago" title="${notch.lastonline}">`))
  assert(html.includes('mi:account_last_online'))
})

test('hides the columns no player has anything in', async () => {
  db.delete(`yuuid:${NOTCH}`)
  db.sortedSetRemove('mi:players:seen', NOTCH)
  await h.tick()

  const { data } = await render('alice')
  assert(!data.showPrefix && !data.showPlaytime && !data.showLastOnline)
})

test('an unknown user goes to the forum index', async () => {
  stubs.nconf.get = k => (k === 'relative_path' ? '/forum' : undefined)
  const { redirect } = await render('nobody')
  assert.strictEqual(redirect, '/forum/')
})
