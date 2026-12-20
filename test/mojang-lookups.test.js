// Lookups at Mojang for the public player routes (#208): only for names and
// ids that can be a player's, encoded, and not repeated after a failure.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const Players = h.load('lib/players')
const { player } = h.load('lib/controllers/controllers-players')

const fetched = []
global.fetch = async url => {
  fetched.push(String(url))
  return { status: 404, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0), headers: { get: () => null }, body: null }
}

// Calls the route's controller, and resolves with the status it answered.
const get = params => new Promise(resolve => {
  const res = {
    status: code => ({ json: () => resolve(code), end: () => resolve(code) }),
    render: () => resolve(200),
  }
  player({ params }, res)
})

test('names and ids that cannot be a player\'s are not looked up', async () => {
  fetched.length = 0

  assert.strictEqual(await get({ name: '..%2F..%2Fsomething' }), 404)
  assert.strictEqual(await get({ name: 'a'.repeat(17) }), 404)
  assert.strictEqual(await get({ id: '../../x' }), 404)
  assert.strictEqual(await get({ id: 'zz'.repeat(16) }), 404)

  assert.deepStrictEqual(fetched, [])
})

test('a name Mojang does not know is asked once, and not again right after', async () => {
  fetched.length = 0

  assert.strictEqual(await get({ name: 'NoSuchPlayer' }), 404)
  assert.strictEqual(await get({ name: 'NoSuchPlayer' }), 404)

  assert.deepStrictEqual(fetched, ['https://api.mojang.com/users/profiles/minecraft/NoSuchPlayer'])
})

test('the list of failed lookups is kept to its limit', () => {
  for (let i = 0; i < 1500; i++) Players.failedProfiles.add(`id${i}`)

  assert.strictEqual(Players.failedProfiles.size, 1000)
  assert.strictEqual(Players.failedProfiles.has('id1499'), true)
  assert.strictEqual(Players.failedProfiles.has('id0'), false)
})
