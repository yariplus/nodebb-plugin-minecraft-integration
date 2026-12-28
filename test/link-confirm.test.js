// The Confirm button of a "/link" key: one key links one player once, and
// confirms made at the same time keep to the link limits.
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')
const h = require('./helpers/harness')()

const { db, settings, stubs } = h

stubs['./src/user'] = {
  getUserField: async uid => `user${uid}`,
  getUsersFields: async uids => uids.map(uid => ({ uid })),
}
stubs['./src/controllers/helpers'] = { notAllowed: (req, res) => res.status(403) }

// Linked groups have their own tests.
const groupsFile = path.join(h.dir, 'lib/linked-groups.js')
require.cache[groupsFile] = { id: groupsFile, filename: groupsFile, loaded: true, exports: { onLink: async () => {}, onUnlink: async () => {}, syncUser: async () => {} } }

const { confirmLink } = h.load('lib/controllers/controllers-integration')

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

// Calls confirmLink as the route does, and resolves with where it redirected.
const confirm = (uid, key) => new Promise((resolve, reject) => {
  const req = { uid, loggedIn: true, params: { key }, session: {} }
  const res = { redirect: resolve, status: () => resolve('403') }

  confirmLink(req, res, reject)
})

const uidsOf = id => [...(db.store.get(`yuuid:${id}:uids`) || new Map()).keys()]
const playersOf = uid => [...(db.store.get(`uid:${uid}:yuuids`) || new Map()).keys()]

test('two accounts confirming one key at once link the player once', async () => {
  settings.allowSharedPlayers = 0
  db.setObject('mi:playerkey:k1', { id: A, name: 'Alice' })
  await h.tick()

  const [first, second] = await Promise.all([confirm(5, 'k1'), confirm(6, 'k1')])

  assert.match(first, /\/user\/user5\/minecraft/)
  assert.match(second, /\/m\/link\/k1$/)
  assert.deepStrictEqual(uidsOf(A), ['5'])
  assert.strictEqual(db.store.has('mi:playerkey:k1'), false)
})

test('a user confirming two keys at once gets no more players than allowed', async () => {
  settings.allowSharedPlayers = 1
  settings.maxPlayersPerUser = 1
  db.setObject('mi:playerkey:k2', { id: A, name: 'Alice' })
  db.setObject('mi:playerkey:k3', { id: B, name: 'Bob' })
  await h.tick()

  await Promise.all([confirm(7, 'k2'), confirm(7, 'k3')])

  assert.strictEqual(playersOf(7).length, 1)
  // The key of the player that was not linked is kept, and can be claimed again.
  const kept = ['k2', 'k3'].filter(key => db.store.has(`mi:playerkey:${key}`))
  assert.strictEqual(kept.length, 1)
  assert.strictEqual(db.store.get(`mi:playerkey:${kept[0]}`).claimed, undefined)
})

test('a key with a character no key has is not looked up', async () => {
  const { getObject } = db
  db.getObject = async key => { assert(!key.includes('\u0000')); return getObject(key) }
  assert.match(await confirm(8, 'a\u0000b'), /\/m\/link\/a%00b$/)
  db.getObject = getObject
})

test('a used key does not link again', async () => {
  settings.maxPlayersPerUser = 0
  const where = await confirm(8, 'k1')

  assert.match(where, /\/m\/link\/k1$/)
  assert.deepStrictEqual(playersOf(8), [])
})

test('a key past its hour does not link, though the database still has it', async () => {
  settings.maxPlayersPerUser = 0
  db.setObject('mi:playerkey:k4', { id: A, name: 'Alice', expires: Date.now() - 1 })
  db.setObject('mi:playerkey:k5', { id: B, name: 'Bob', expires: Date.now() + 60000 })
  await h.tick()

  assert.match(await confirm(9, 'k4'), /\/m\/link\/k4$/)
  assert.deepStrictEqual(playersOf(9), [])
  assert.match(await confirm(9, 'k5'), /\/user\/user9\/minecraft/)
  assert.deepStrictEqual(playersOf(9), [B])
})

test('confirming a player that is linked already keeps the link, whatever the limits are now', async () => {
  settings.allowSharedPlayers = 1
  settings.maxPlayersPerUser = 0
  db.setObject('mi:playerkey:k10', { id: A, name: 'Alice' })
  db.setObject('mi:playerkey:k11', { id: B, name: 'Bob' })
  await h.tick()
  await confirm(10, 'k10')
  await h.tick()
  await confirm(10, 'k11')
  const before = new Map(db.store.get('uid:10:yuuids'))
  assert.strictEqual(before.size, 2)

  // Fewer players than the user has, and A is another user's too.
  settings.allowSharedPlayers = 0
  settings.maxPlayersPerUser = 1
  db.setObject('mi:playerkey:k12', { id: A, name: 'Alice' })
  await h.tick()

  assert.match(await confirm(10, 'k12'), /\/user\/user10\/minecraft$/)
  assert.deepStrictEqual(db.store.get('uid:10:yuuids'), before)
  assert.strictEqual(db.store.has('mi:playerkey:k12'), false)
})
