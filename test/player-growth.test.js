// How much is stored of players who never linked: a server can add only so
// many new ones, and the oldest are removed over a limit.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const Players = h.load('lib/players')
const C = h.load('lib/controllers/controllers-servers')
const LG = h.load('lib/linked-groups')

const id = i => String(i).padStart(32, 'a')
const list = (from, count) => Array.from({ length: count }, (x, i) => ({ id: id(from + i), name: `P${from + i}` }))
const seen = () => db.sortedSetCard('mi:players:seen')
const send = (sid, players) => h.call(C.status, { sid, players, onlinePlayers: players.length })

test.beforeEach(async () => {
  db.store.clear()
  for (const sid of ['0', '1', '2', '3', '4']) {
    db.sortedSetAdd('mi:servers', 1, sid)
    db.setObject(`mi:server:${sid}:config`, { name: 'A', APIKey: 'k' })
  }
  await h.tick()
})

test('a server can add only so many new players an hour, and all are listed', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1.8e12 })
  await send('1', list(0, 5000))
  await h.tick()
  assert.strictEqual(await seen(), 5000)

  t.mock.timers.setTime(1.8e12 + 60000)
  // 60 have left. 83 of the 100 new players fit in a minute's share.
  await send('1', [...list(60, 4900), ...list(5000, 100)])
  await h.tick()
  assert.strictEqual(await seen(), 5083)
  assert.strictEqual(await db.sortedSetCard('mi:server:1:players:playtime'), 5083)
  assert.strictEqual(await db.sortedSetCard('mi:server:1:players'), 5000)
  // Those the forum knows are counted as before.
  assert.strictEqual(await db.sortedSetScore('mi:server:1:players:playtime', id(100)), 120000)
  assert.strictEqual(h.logs.filter(([level, text]) => level === 'warn' && text.includes('more new players')).length, 1)

  // The rest is stored later, and another server has its own share.
  t.mock.timers.setTime(1.8e12 + 180000)
  await send('1', list(5000, 100))
  await send('2', list(9000, 50))
  await h.tick()
  assert.strictEqual(await seen(), 5150)
})

test('a new player over the limit can join, a linked one is always stored', async () => {
  await send('3', list(20000, 5000))
  const join = i => h.call(C.join, { sid: '3', id: id(i), name: `Q${i}`, displayName: 'Q', pocket: true })

  await join(1)
  assert.strictEqual(await db.exists(`yuuid:${id(1)}`), false)
  assert.strictEqual(await db.isSortedSetMember('mi:server:3:players', `Q1:pocket:${id(1)}`), true)
  await h.call(LG.writePlayerRanks, { sid: '3', id: id(1), ranks: ['vip'] })
  assert.strictEqual(await db.exists(`mi:yuuid:${id(1)}:ranks`), false)

  await db.sortedSetAdd('yuuid:linked', 1, id(2))
  await join(2)
  await h.call(LG.writePlayerRanks, { sid: '3', id: id(2), ranks: ['vip'] })
  await h.tick()
  assert.strictEqual(await db.getObjectField(`yuuid:${id(2)}`, 'name'), 'Q2')
  assert.strictEqual(await db.exists(`mi:yuuid:${id(2)}:ranks`), true)
  assert.notStrictEqual(await db.sortedSetScore('mi:players:seen', id(2)), null)
})

test('the players seen longest ago are removed, but no linked one and none of the top', async () => {
  const playtime = 'mi:server:4:players:playtime'
  for (let i = 0; i < 1300; i++) {
    db.sortedSetAdd('mi:players:seen', i + 1, id(i))
    db.setObject(`yuuid:${id(i)}`, { name: `P${i}` })
    db.setObject(`mi:yuuid:${id(i)}:ranks`, { 4: '[]' })
    db.sortedSetAdd(playtime, 1000 + i, i % 2 ? id(i) : `pocket:${id(i)}`)
  }
  // Linked: listed as such, or only by its own links or field.
  db.sortedSetAdd('yuuid:linked', 1, id(0))
  db.sortedSetAdd(`yuuid:${id(1)}:uids`, 1, '5')
  db.setObjectField(`yuuid:${id(2)}`, 'uid', '6')
  // The most play time.
  db.sortedSetAdd(playtime, 1e9, id(3))
  await h.tick()

  // Within the limit nothing is removed.
  assert.strictEqual(await Players.prunePlayers(1200, 1), 0)
  assert.strictEqual(await seen(), 1300)

  assert.strictEqual(await Players.prunePlayers(100, 1), 1196)
  const left = [0, 1, 2, 3, ...Array.from({ length: 100 }, (x, i) => 1200 + i)].map(id)
  assert.deepStrictEqual(await db.getSortedSetRange('mi:players:seen', 0, -1), left)
  assert.deepStrictEqual((await db.scan({ match: 'yuuid:*' })).filter(key => /^yuuid:\w{32}$/.test(key)).sort(), left.map(x => `yuuid:${x}`).sort())
  assert.strictEqual((await db.scan({ match: 'mi:yuuid:*:ranks' })).length, 104)
  assert.strictEqual(await db.sortedSetCard(playtime), 104)

  // Those passed over don't make newer ones go.
  assert.strictEqual(await Players.prunePlayers(100, 1), 0)
})

test('play times of ids never listed as seen are limited too', async () => {
  const playtime = 'mi:server:4:players:playtime'
  for (let i = 0; i < 900; i++) db.sortedSetAdd(playtime, i, `pocket:odd.${i}`)
  db.sortedSetAdd(playtime, 0, id(1))
  db.sortedSetAdd('yuuid:linked', 1, id(1))
  await h.tick()

  await Players.prunePlayers(100, 10)
  const left = await db.getSortedSetRange(playtime, 0, -1)
  assert.strictEqual(left.length, 100)
  assert(left.includes(id(1)))
  assert(left.includes('pocket:odd.899'))
  assert(!left.includes('pocket:odd.0'))
})
