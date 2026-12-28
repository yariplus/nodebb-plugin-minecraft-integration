// The server a page's address names, by its slug or its id.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const { sidFromSlug } = h.load('lib/middleware')

const sidOf = slug => new Promise((resolve, reject) => {
  const req = { params: { slug } }
  sidFromSlug(req, {}, err => (err ? reject(err) : resolve(req.params.sid)))
})

test('a server is found by its slug, also one made only of digits', async () => {
  await db.sortedSetAdd('mi:servers:slugs', 0, 'survival')
  await db.sortedSetAdd('mi:servers:slugs', 3, '2024')
  await db.sortedSetAdd('mi:servers:slugs', 4, '0000')

  assert.strictEqual(await sidOf('survival'), 0)
  assert.strictEqual(await sidOf('2024'), 3)
  assert.strictEqual(await sidOf('0000'), 4)
})

test('a number that is no server\'s slug is an id', async () => {
  assert.strictEqual(await sidOf('1'), '1')
  assert.strictEqual(await sidOf('nothing'), undefined)
})
