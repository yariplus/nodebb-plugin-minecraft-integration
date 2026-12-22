// What a server is told of a player's link: in the join reply, and when the
// player is linked or unlinked (for the Minecraft plugin's Require Linking).
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')
const h = require('./helpers/harness')()

const { db, emitted, stubs } = h

const users = { 5: { uid: 5, username: 'yariplus', userslug: 'yariplus', picture: '' } }
stubs['./src/user'] = {
  getUserFields: (uid, fields, next) => setImmediate(() => next(null, users[uid] || null)),
  getUsersFields: async uids => uids.map(uid => users[uid] || {}),
  notifications: { getUnreadCount: async () => 0 },
}

// Linked groups have their own tests.
const groupsFile = path.join(h.dir, 'lib/linked-groups.js')
require.cache[groupsFile] = { id: groupsFile, filename: groupsFile, loaded: true, exports: { onLink: async () => {}, onUnlink: async () => {}, syncUser: async () => {} } }

const Servers = h.load('lib/controllers/controllers-servers')
const { link, unlink } = h.load('lib/players')
const { serverRoom } = h.load('lib/middleware')
// A server's connections joined its room with its API key.
const room = sid => serverRoom(sid, `key${sid}`)

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const linkEvents = () => emitted.filter(e => e.ev === 'eventPlayerLink')

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0'); db.sortedSetAdd('mi:servers', 1, '1')
  db.setObject('mi:server:0:config', { name: 'A', APIKey: 'key0' }); db.setObject('mi:server:1:config', { name: 'B', APIKey: 'key1' })
  // Names the forum has looked up already, so that no test asks Mojang.
  db.setObject('mi:name:Alice', { uuid: A })
  await h.tick()
})

test('the join reply says an unlinked player has no user', async () => {
  const reply = await h.call(Servers.join, { sid: '0', id: A, name: 'Alice', displayName: 'Alice' })

  assert.deepStrictEqual(reply, { user: null })
})

test('linking tells every server the player is linked', async () => {
  emitted.length = 0
  await new Promise((resolve, reject) => link(A, '5', err => (err ? reject(err) : resolve())))
  await h.tick()

  assert.deepStrictEqual(linkEvents().map(e => [e.room, e.d]), [
    [room(0), { id: A, linked: true }],
    [room(1), { id: A, linked: true }],
  ])
})

test('the join reply names a linked player\'s user', async () => {
  const reply = await h.call(Servers.join, { sid: '0', id: A, name: 'Alice', displayName: 'Alice' })

  assert.strictEqual(reply.user.username, 'yariplus')
})

test('unlinking tells every server the player is not linked', async () => {
  emitted.length = 0
  await new Promise((resolve, reject) => unlink(A, '5', err => (err ? reject(err) : resolve())))
  await h.tick()

  assert.deepStrictEqual(linkEvents().map(e => e.d), [{ id: A, linked: false }, { id: A, linked: false }])
})

test('the Minecraft page is not on the profile of a user of another forum', async () => {
  const links = async uid => (await h.call(h.load('lib/hooks').filter.user.profileMenu, { uid, links: [] })).links.map(link => link.id)

  assert.deepStrictEqual(await links(5), ['minecraft'])
  assert.deepStrictEqual(await links('5'), ['minecraft'])
  assert.deepStrictEqual(await links('https://forum.example/uid/5'), [])
})
