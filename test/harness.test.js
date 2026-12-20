// The test database keeps to the ranges it is asked for, as NodeBB's does (#229).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h

test.before(async () => {
  for (let i = 1; i <= 5; i++) db.sortedSetAdd('z', i, `m${i}`)
  await h.tick()
})

test('ranges take start and stop indexes, both included', async () => {
  assert.deepStrictEqual(await db.getSortedSetRange('z', 0, -1), ['m1', 'm2', 'm3', 'm4', 'm5'])
  assert.deepStrictEqual(await db.getSortedSetRange('z', 1, 2), ['m2', 'm3'])
  assert.deepStrictEqual(await db.getSortedSetRange('z', -2, -1), ['m4', 'm5'])
  assert.deepStrictEqual(await db.getSortedSetRevRange('z', 0, 1), ['m5', 'm4'])
})

test('ranges by score take a start and a count', async () => {
  assert.deepStrictEqual(await db.getSortedSetRangeByScore('z', 0, -1, 2, 4), ['m2', 'm3', 'm4'])
  assert.deepStrictEqual(await db.getSortedSetRangeByScore('z', 1, 1, 2, 4), ['m3'])
  assert.deepStrictEqual(await db.getSortedSetRevRangeByScore('z', 0, 2, '+inf', '-inf'), ['m5', 'm4'])
})
