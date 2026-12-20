// Avatar fetches for players the forum doesn't know, and the avatar list (#210).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const Players = h.load('lib/players')
const Avatars = h.load('lib/avatars')

const known = name => h.call((d, n) => Avatars.isKnownPlayer(name, n))

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

test('a player a server reported is known, by name in any case', async () => {
  assert.strictEqual(await known('Alice'), false)

  await h.call(Players.markSeen, [{ id: A, name: 'Alice' }])

  assert.strictEqual(await known('Alice'), true)
  assert.strictEqual(await known('alice'), true)
  assert.strictEqual(await known('Bob'), false)
})

test('a linked player is known', async () => {
  db.setObject('mi:name:Linked', { uuid: 'b'.repeat(32) })
  db.setObject(`yuuid:${'b'.repeat(32)}`, { name: 'Linked' })
  await h.tick()

  assert.strictEqual(await known('Linked'), true)
})

test('a name only looked up at Mojang is not known', async () => {
  db.setObject('mi:name:Random', { uuid: 'c'.repeat(32) })
  await h.tick()

  assert.strictEqual(await known('Random'), false)
})

test('requests by visitors cannot use up the budget of the forum\'s pages', () => {
  let requests = 0
  while (Avatars.takeUnknownFetch('request')) requests++

  assert.strictEqual(requests, 10)
  assert.strictEqual(Avatars.takeUnknownFetch('page'), true)
})

test('the avatar list can be read a part at a time', async () => {
  for (const name of ['Ann', 'Ben', 'Cat']) {
    db.set(`mi:avatar:mojang:${name}`, 'AAAA')
    db.sortedSetAdd('mi:avatars', Date.now(), `mojang:${name}`)
  }
  await h.tick()

  const part = await h.call(Avatars.listAvatars, { start: 1, count: 1 })
  assert.deepStrictEqual(part.map(avatar => avatar.name), ['Ben'])

  const all = await h.call(Avatars.listAvatars, {})
  assert.strictEqual(all.length, 3)
})
