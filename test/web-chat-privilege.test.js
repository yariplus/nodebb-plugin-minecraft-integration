// The "Send Minecraft web chat" global privilege decides who can send chat
// from the forum to the server.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db, emitted, stubs } = h
const privileges = stubs['./src/privileges']
stubs['./src/user'] = {
  getUserField: (uid, field, next) => setImmediate(() => next(null, 'webuser')),
  getUsersFields: (uids, fields, next) => setImmediate(() => next(null, uids.map(uid => ({ uid, username: 'webuser', userslug: 'webuser', picture: '' })))),
  bans: { isBanned: async () => false },
  checkMuted: async () => {},
}
// As on NodeBB 4.17, whose global moderators group is named global-moderators.
// Another group the plugin might give it to does not exist here.
stubs['./src/groups'] = { GLOBAL_MODERATORS: 'global-moderators', exists: async name => ['verified-users', 'global-moderators'].includes(name) }

const P = h.load('lib/privileges')
const C = h.load('lib/controllers/controllers-chat')
const W = h.load('lib/widgets/chat')
const plugin = require('../plugin.json')

test('the privilege is added to the global privileges, as a posting privilege', async () => {
  const map = new Map()
  await P.addGlobalPrivileges({ privileges: map })
  assert.deepStrictEqual(map.get('mi:web-chat'), { label: '[[mi:privilege_web_chat]]', type: 'posting' })

  const strings = require('../public/language/en-US/mi.json')
  assert.ok(strings.privilege_web_chat)
  assert.ok(plugin.hooks.some(hook => hook.hook === 'static:privileges.global.init' && hook.method === 'Hooks.static.privileges.global.init'))
})

test('the defaults are given once, to verified users and global moderators', async () => {
  await P.giveDefaults()
  await P.giveDefaults()
  assert.deepStrictEqual(privileges.given, [
    { privileges: ['groups:mi:web-chat'], group: 'verified-users' },
    { privileges: ['groups:mi:web-chat'], group: 'global-moderators' },
  ])
})

test('a user without the privilege cannot send web chat', async () => {
  db.setObject('mi:server:0:config', { name: 'S' })
  for (const uid of [5, 6]) db.sortedSetAdd(`uid:${uid}:yuuids`, 1, `abc${uid}`)
  privileges.denied.add(5)

  await assert.rejects(h.call(C.web, { socket: { uid: 5 }, sid: 0, message: 'hello' }), /no-privileges/)
  await h.tick()
  assert.strictEqual(emitted.filter(e => e.ev === 'mi.PlayerChat').length, 0)

  await h.call(C.web, { socket: { uid: 6 }, sid: 0, message: 'hello' })
  await h.tick()
  assert.strictEqual(emitted.filter(e => e.ev === 'mi.PlayerChat').length, 1)

  // Guests never have it.
  assert.strictEqual(await P.canWebChat(0), false)
  assert.strictEqual(await P.canWebChat(-1), false)
})

test('the widget shows the box for sending only to linked users with the privilege', async () => {
  // uids 5 and 6 have a linked player; 7 has none.
  for (const uid of [5, 6]) {
    db.sortedSetAdd(`uid:${uid}:yuuids`, 1, `abc${uid}`)
    db.setObject(`mi:profile:abc${uid}`, { id: `abc${uid}`, name: `Steve${uid}` })
  }

  const template = fs.readFileSync(path.join(h.dir, 'public/templates/minecraft-integration/widgets/chat.tpl'), 'utf8').replace(/<!-- IMPORT [^>]*-->/, '')
  benchpress.registerHelper('tx', key => key)
  const hasInput = async uid => {
    const data = await h.call(W.render, { sid: 0, uid })
    return (await benchpress.compileRender(template, data)).includes('<input')
  }

  assert.strictEqual(await hasInput(6), true)
  assert.strictEqual(await hasInput(5), false)
  assert.strictEqual(await hasInput(7), false)
  assert.strictEqual(await hasInput(0), false)
})
