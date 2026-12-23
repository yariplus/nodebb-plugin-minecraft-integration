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

test('a player no server has reported is looked up only so many times a minute', async () => {
  fetched.length = 0
  const { db } = h
  const id = i => String(i).padStart(32, 'f')
  await db.setObject('mi:players:seen:names', { [id(99)]: 'Seen' })
  await db.setObject('mi:players:seen:byname', { seen: id(99) })

  const answers = []
  for (let i = 0; i < 15; i++) answers.push(await get({ id: id(i) }))
  // One was taken by the name above.
  assert.deepStrictEqual(answers, [...Array(9).fill(404), ...Array(6).fill(429)])
  assert.strictEqual(await get({ name: 'MadeUp' }), 429)
  assert.strictEqual(fetched.length, 9)

  // Mojang has neither, but a server does.
  assert.strictEqual(await get({ id: id(99) }), 200)
  assert.strictEqual(await get({ name: 'Seen' }), 200)
})

test('another spelling of a name a server has reported is no other question', async () => {
  const { db } = h
  const [id, bedrock] = ['b'.repeat(32), `${'0'.repeat(16)}0009000000000abc`]
  await db.setObject('mi:players:seen:names', { [id]: 'Spelled', [bedrock]: '.Bed' })
  await db.setObject('mi:players:seen:byname', { spelled: id, '.bed': bedrock })
  fetched.length = 0

  for (const name of ['sPELLED', 'SPELLED', 'Spelled', 'spelled', '.BED', '.bed']) assert.strictEqual(await get({ name }), 200)
  assert.deepStrictEqual(fetched.filter(url => /users\/profiles/.test(url)), ['https://api.mojang.com/users/profiles/minecraft/Spelled'])

  // The player has another name now.
  await db.setObjectField('mi:players:seen:names', id, 'Renamed')
  await db.delete('mi:name:Spelled')
  fetched.length = 0
  for (const name of ['sPELLED', 'SPELLED', 'spelled']) await get({ name })
  assert.deepStrictEqual(fetched.filter(url => /users\/profiles/.test(url)), ['https://api.mojang.com/users/profiles/minecraft/spelled'])
})

test('a Bedrock name is found if a server has reported it, and never asked of Mojang', async () => {
  const { db } = h
  const id = `${'0'.repeat(16)}0009000000000def`
  await db.setObjectField('mi:players:seen:names', id, '.ゲーマー 太郎')
  await db.setObjectField('mi:players:seen:byname', '.ゲーマー 太郎', id)
  fetched.length = 0

  assert.strictEqual(await get({ name: '.ゲーマー 太郎' }), 200)
  // Not counted against the limit on unknown names, which is used up by now.
  assert.strictEqual(await get({ name: '.Nobody 太郎' }), 404)
  assert.deepStrictEqual(fetched, [])
})

test('the first answer has the profile', async () => {
  const { db } = h
  const id = 'e'.repeat(32)
  await db.setObject(`yuuid:${id}`, { id, name: 'OldName' })
  const { fetch } = global
  const body = JSON.stringify({ id, name: 'NewName', properties: [{ name: 'textures', value: 'x' }] })
  global.fetch = async () => new global.Response(body)

  const [first, second] = await Promise.all([1, 2].map(() => Players.lookUpPlayer({ id }, () => false)))
  assert.deepStrictEqual(first, { id, name: 'NewName', properties: [{ name: 'textures', value: 'x' }] })
  assert.deepStrictEqual(second, first)
  global.fetch = fetch
})

test('the list of failed lookups is kept to its limit', () => {
  for (let i = 0; i < 1500; i++) Players.failedProfiles.add(`id${i}`)

  assert.strictEqual(Players.failedProfiles.size, 1000)
  assert.strictEqual(Players.failedProfiles.has('id1499'), true)
  assert.strictEqual(Players.failedProfiles.has('id0'), false)
})
