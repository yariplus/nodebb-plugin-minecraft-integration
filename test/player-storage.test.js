// What is stored about players, on databases that differ in what they take.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const A = 'a'.repeat(32)
const B = 'b'.repeat(32)

test('a player named as a field of MongoDB\'s documents is not stored by name', async () => {
  const Players = h.load('lib/players')
  await new Promise((resolve, reject) => Players.markSeen([{ id: A, name: '_key' }, { id: B, name: 'Bob' }], err => (err ? reject(err) : resolve())))

  assert.deepStrictEqual({ ...await db.getObject('mi:players:seen:byname') }, { bob: B })
  assert.strictEqual(await db.getObjectField('mi:players:seen:names', A), '_key')
})

test('the id of a name is kept for a day, in seconds', () => {
  assert.strictEqual(h.load('lib/config').getPlayerExpiry(), 24 * 60 * 60)
})

test('a stored profile gives its id, name and properties', async () => {
  const Players = h.load('lib/players')
  const textures = [{ name: 'textures', value: 'x' }]
  db.sortedSetAdd('uid:7:yuuids', 1, A)

  for (const [stored, expected] of [[JSON.stringify(textures), textures], [textures, textures], ['[object Object]', []], [undefined, []]]) {
    await db.delete(`mi:profile:${A}`)
    await db.setObject(`mi:profile:${A}`, { id: A, name: 'Alice', properties: stored, expireAt: new Date() })
    const [player] = await new Promise((resolve, reject) => Players.getPlayersByUid(7, (err, players) => (err ? reject(err) : resolve(players))))
    assert.deepStrictEqual(player, { id: A, name: 'Alice', properties: expected })
  }
})

test('a name another player had is asked from Mojang again, once a minute', async t => {
  const Players = h.load('lib/players')
  let asked = 0
  t.mock.method(global, 'fetch', async () => {
    asked++
    return new global.Response(JSON.stringify({ id: B, name: 'Taken' }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  const check = id => new Promise((resolve, reject) => Players.checkUuidOfName('Taken', id, (err, uuid) => (err ? reject(err) : resolve(uuid))))

  await db.setObject('mi:name:Taken', { uuid: A })
  assert.strictEqual(await check(A), A)
  assert.strictEqual(asked, 0)

  // The stored id is the old owner's.
  assert.strictEqual(await check(B), B)
  assert.strictEqual(asked, 1)

  // An offline server's id never matches.
  assert.strictEqual(await check('c'.repeat(32)), B)
  assert.strictEqual(asked, 1)
})

test('Bedrock players have their names in lists, and Mojang is not asked for them', async t => {
  const Servers = h.load('lib/servers')
  const asked = []
  t.mock.method(global, 'fetch', async url => { asked.push(String(url)); throw new Error('offline') })

  const floodgate = '0'.repeat(16) + 'f'.repeat(16)
  const pocket = 'd'.repeat(32)
  const java = 'e'.repeat(32)
  await db.setObject(`yuuid:${pocket}`, { name: 'Pocket Pete' })
  // Only seen in a status: it never sent a join.
  await db.setObject('mi:players:seen:names', { [floodgate]: '.Fred', [java]: 'Jane' })
  await db.sortedSetAdd('mi:server:0:players:playtime', [3, 2, 1], [`pocket:${pocket}`, floodgate, java])

  const top = await new Promise((resolve, reject) => Servers.getTopPlayersByPlaytimes('0', 5, (err, players) => (err ? reject(err) : resolve(players))))
  await h.tick()
  assert.deepStrictEqual(top.map(player => [player.id, player.name]), [[`pocket:${pocket}`, 'Pocket Pete'], [floodgate, '.Fred'], [java, 'Jane']])
  assert.strictEqual(asked.length, 1)
  assert(asked[0].includes(java))
})
