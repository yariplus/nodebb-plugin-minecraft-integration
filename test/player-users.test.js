// The forum users of the players on a page, for the links on their avatars.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, stubs } = h
const id = n => String(n).repeat(32)

let reads = 0
stubs['./src/user'] = {
  getUsersFields: (uids, fields, next) => { reads++; next(null, uids.map(uid => (uid === '9' ? { uid: 0, username: '[[global:guest]]', userslug: '' } : { uid: Number(uid), username: `User ${uid}`, userslug: `user-${uid}` }))) },
}
const { playerUsers } = h.load('lib/controllers/controllers-users')
const ask = (ids, uid = 1) => h.call(playerUsers, { ids, socket: { uid } })

test.before(async () => {
  // Player 1 has users 5 and 6, and 5 is its primary one. 2's primary is gone.
  db.sortedSetAdd(`yuuid:${id(1)}:uids`, 1, '5'); db.sortedSetAdd(`yuuid:${id(1)}:uids`, 2, '6'); db.setObject(`yuuid:${id(1)}`, { uid: '5' })
  db.sortedSetAdd(`yuuid:${id(2)}:uids`, 1, '7'); db.setObject(`yuuid:${id(2)}`, { uid: '8' })
  // 3 is linked to a user who was deleted. 4 is not linked.
  db.sortedSetAdd(`yuuid:${id(3)}:uids`, 1, '9')
  await h.tick()
})

test('the primary user of each player, all in one read', async () => {
  reads = 0
  assert.deepStrictEqual(await ask([id(1), id(2), id(3), id(4), id(1)]), {
    [id(1)]: { username: 'User 5', userslug: 'user-5' },
    [id(2)]: { username: 'User 7', userslug: 'user-7' },
  })
  assert.strictEqual(reads, 1)
})

test('a pocket player is found by the id it is listed with', async () => {
  assert.deepStrictEqual(Object.keys(await ask([`pocket:${id(1)}`])), [`pocket:${id(1)}`])
})

test('nothing for anyone who may not view users, nor for ids that are none', async () => {
  stubs['./src/privileges'].denied.add(0)
  assert.deepStrictEqual(await ask([id(1)], 0), {})

  for (const ids of [undefined, 'x', [], [null, {}, 5, '../x', '__proto__']]) assert.deepStrictEqual(await ask(ids), {})
})

test('at most 500 players are looked up at once', async () => {
  const asked = []
  const before = db.getSortedSetsMembers
  db.getSortedSetsMembers = (keys, next) => { asked.push(keys.length); return before(keys, next) }
  await ask(Array.from({ length: 2000 }, (x, i) => i.toString(16).padStart(32, '0')))
  db.getSortedSetsMembers = before
  assert.deepStrictEqual(asked, [500])
})
