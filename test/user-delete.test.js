// A deleted forum user's players are unlinked (#215).
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')
const h = require('./helpers/harness')()

const { db, stubs } = h

// NodeBB answers for a deleted user with uid 0, as a former user.
const users = { 5: { uid: 5, username: 'yariplus', userslug: 'yariplus', picture: '' } }
const userFields = uid => users[uid] || { uid: 0, username: '[[global:former-user]]', userslug: '', picture: '' }
stubs['./src/user'] = {
  getUserFields: (uid, fields, next) => setImmediate(() => next(null, userFields(uid))),
  getUsersFields: (uids, fields, next) => setImmediate(() => next(null, uids.map(userFields))),
}

// Linked groups have their own tests.
const groupsFile = path.join(h.dir, 'lib/linked-groups.js')
require.cache[groupsFile] = { id: groupsFile, filename: groupsFile, loaded: true, exports: { onLink: async () => {}, onUnlink: async () => {}, syncUser: async () => {} } }

const Hooks = h.load('lib/hooks')
const Users = h.load('lib/users')
const { link } = h.load('lib/players')

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const read = (fn, ...args) => new Promise((resolve, reject) => fn(...args, (err, value) => (err ? reject(err) : resolve(value))))

test('a deleted user is not listed or found as a player\'s user', async () => {
  await read(link, A, '5')
  await read(link, B, '9')

  const listed = await read(Users.getLinkedUsers, {})
  assert.deepStrictEqual(listed.map(user => user.uid), [5])
  assert.strictEqual(await read(Users.getUserFromUuid, B), null)
  assert.strictEqual((await read(Users.getUserFromUuid, A)).uid, 5)
})

test('deleting a user unlinks their players and removes their web chat', async () => {
  const Chat = h.load('lib/chat')
  db.sortedSetAdd('mi:servers', 0, '0')
  await h.tick()
  for (const uid of [9, 5, 9]) await h.call((d, n) => Chat.createChat('0', { type: 'web', uid, name: `user${uid}`, message: 'hi' }, n))
  await h.call((d, n) => Chat.createChat('0', { type: 'player', id: B, name: 'Bob', message: 'hi' }, n))

  // Not for a user of another forum, whose uid is an address.
  const range = db.getSortedSetRange
  db.getSortedSetRange = () => assert.fail('nothing to look for')
  await Hooks.static.user.delete({ uid: 'https://example.org/uid/9' })
  db.getSortedSetRange = range

  await Hooks.static.user.delete({ uid: 9 })

  const { chats } = await h.call((d, n) => Chat.getChats('0', 50, n))
  assert.deepStrictEqual(chats.map(chat => chat.name).sort(), ['Bob', 'user5'])
  assert.strictEqual([...db.store.keys()].filter(key => key.startsWith('mi:server:0:chat:')).length, 2)

  assert.deepStrictEqual(await read(db.getSortedSetRange, 'uid:9:yuuids', 0, -1), [])
  assert.deepStrictEqual(await read(db.getSortedSetRange, `yuuid:${B}:uids`, 0, -1), [])
  assert.deepStrictEqual(await read(db.getSortedSetRange, 'mi:uid:linked', 0, -1), ['5'])
  assert.deepStrictEqual(await read(db.getSortedSetRange, 'yuuid:linked', 0, -1), [A])
})
