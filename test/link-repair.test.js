// Links as 0.9.0-alpha.1 left them are put right when the plugin starts.
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')
const h = require('./helpers/harness')()

const { db, stubs } = h
stubs['./src/user'] = { exists: async uid => ['2', '3', '5'].includes(String(uid)) }

// Linked groups have their own tests.
const groupsFile = path.join(h.dir, 'lib/linked-groups.js')
require.cache[groupsFile] = { id: groupsFile, filename: groupsFile, loaded: true, exports: { onLink: async () => {}, onUnlink: async () => {}, syncUser: async () => {} } }

const { repairLinks, getLinkProblem } = h.load('lib/players')

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const GONE = 'cccccccccccccccccccccccccccccccc'
const run = () => new Promise((resolve, reject) => repairLinks(err => (err ? reject(err) : resolve())))
const members = key => db.getSortedSetRange(key, 0, -1)
const link = (id, uid, time) => {
  db.sortedSetAdd(`yuuid:${id}:uids`, time, uid)
  db.sortedSetAdd(`uid:${uid}:yuuids`, time, id)
}

test('half removed links and those of deleted users are repaired once', async () => {
  // User 2 has A left after unlinking B, 3 still has B, 4 is deleted.
  link(A, 2, 100)
  link(B, 3, 200)
  link(A, 4, 300)
  db.setObject(`yuuid:${A}`, { uid: 4 })
  // User 5's only player was deleted, which left both on the lists.
  db.sortedSetAdd('mi:uid:linked', [200, 300, 400], [3, 4, 5])
  db.sortedSetAdd('yuuid:linked', [300, 400], [A, GONE])
  await h.tick()

  await run()

  assert.deepStrictEqual(await members('mi:uid:linked'), ['2', '3'])
  assert.deepStrictEqual((await members('yuuid:linked')).sort(), [A, B])
  assert.deepStrictEqual(await members(`yuuid:${A}:uids`), ['2'])
  assert.deepStrictEqual(await members('uid:4:yuuids'), [])
  assert.strictEqual(String(await db.getObjectField(`yuuid:${A}`, 'uid')), '2')
  assert.strictEqual(await db.getObjectField('user:2', 'yuuid'), A)
  assert.strictEqual(await db.sortedSetScore('mi:uid:linked', '2'), 100)

  // Not run again.
  db.sortedSetAdd('mi:uid:linked', 1, 99)
  await run()
  assert((await members('mi:uid:linked')).includes('99'))
})

test('a player whose account was deleted while the plugin was off can be linked again', async () => {
  link(GONE, 4, 500)
  db.sortedSetAdd('mi:uid:linked', 500, 4)
  link(B, 3, 200)
  await h.tick()

  h.settings.allowSharedPlayers = 0
  assert.strictEqual(await getLinkProblem(B, 2), 'player-taken')
  assert.strictEqual(await getLinkProblem(GONE, 2), null)
  assert.deepStrictEqual(await members(`yuuid:${GONE}:uids`), [])
  assert(!(await members('mi:uid:linked')).includes('4'))
})
