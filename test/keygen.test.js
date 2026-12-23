// The /link command's key, and what it says of the player's links (#84 of the Minecraft plugin).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, settings, stubs } = h

const names = { 5: 'yariplus', 6: 'alice' }
stubs['./src/user'] = {
  exists: async uid => !!names[uid],
  // As NodeBB's for an account that is gone.
  getUsersFields: async (uids, fields) => uids.map(uid => ({ uid, username: names[uid] || '[[global:former-user]]' })),
}
stubs['./src/controllers/helpers'] = {}

const { keygen } = h.load('lib/controllers/controllers-integration')

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

test.before(async () => {
  // Player A is linked to uid 5. Player B to no one.
  db.sortedSetAdd(`yuuid:${A}:uids`, 1, '5')
  db.sortedSetAdd('uid:5:yuuids', 1, A)
  await h.tick()
})

test('a player linked to no one gets a key and no names', async () => {
  const result = await h.call(keygen, { id: B, name: 'Bob' })

  assert.match(result.key, /\S/)
  assert.deepStrictEqual(result.linked, [])
  assert.strictEqual(result.linkAnother, true)
})

test('a linked player is told who to, and may link another account when players may be shared', async () => {
  const result = await h.call(keygen, { id: A, name: 'Alice' })

  assert.match(result.key, /\S/)
  assert.deepStrictEqual(result.linked, ['yariplus'])
  assert.strictEqual(result.linkAnother, true)
})

test('a linked player may not link another account when players may not be shared', async () => {
  settings.allowSharedPlayers = '0'
  const result = await h.call(keygen, { id: A, name: 'Alice' })
  delete settings.allowSharedPlayers

  assert.deepStrictEqual(result.linked, ['yariplus'])
  assert.strictEqual(result.linkAnother, false)
})

test('of two keys asked for at once, only the last one works', async () => {
  const [first, second] = await Promise.all([h.call(keygen, { id: B, name: 'Bob' }), h.call(keygen, { id: B, name: 'Bob' })])

  assert(!db.store.has(`mi:playerkey:${first.key}`))
  assert.strictEqual((await db.getObject(`mi:playerkey:${second.key}`)).id, B)
})

test('every forum user a shared player is linked to is named', async () => {
  db.sortedSetAdd(`yuuid:${A}:uids`, 2, '6')
  await h.tick()

  const result = await h.call(keygen, { id: A, name: 'Alice' })

  assert.deepStrictEqual(result.linked, ['yariplus', 'alice'])
})

test('an account deleted while the plugin was off does not keep the player', async () => {
  const C = 'c'.repeat(32)
  db.sortedSetAdd(`yuuid:${C}:uids`, 1, '9')
  db.sortedSetAdd('uid:9:yuuids', 1, C)
  await h.tick()

  settings.allowSharedPlayers = '0'
  const result = await h.call(keygen, { id: C, name: 'Carol' })
  delete settings.allowSharedPlayers

  assert.deepStrictEqual(result.linked, [])
  assert.strictEqual(result.linkAnother, true)
  assert.deepStrictEqual(await db.getSortedSetRange(`yuuid:${C}:uids`, 0, -1), [])
})
