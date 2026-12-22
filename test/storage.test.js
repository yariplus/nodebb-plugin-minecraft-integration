// What the plugin stores, and how long: pings (#199), scoreboards (#200),
// chat (#201), deleting a server and its slugs (#202), and the graphs'
// readings (#219).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, stubs } = h
stubs['./src/user'] = {
  getUsersFields: (uids, fields, next) => setImmediate(() => next(null, [])),
}

const Servers = h.load('lib/servers')
const Chat = h.load('lib/chat')
const { GRAPH: PLAYERS } = h.load('lib/widgets/players-graph')
const { GRAPH: TPS } = h.load('lib/widgets/tps-graph')
const { drawLineGraph, clearCache } = h.load('lib/widgets/line-graph')

const call = (fn, ...args) => new Promise((resolve, reject) => fn(...args, (err, v) => (err ? reject(err) : resolve(v))))
const has = key => db.store.has(key) && !(db.store.get(key) instanceof Map && !db.store.get(key).size)
const keysOf = prefix => [...db.store.keys()].filter(key => key.startsWith(prefix) && has(key))

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

test('pings are kept for a day, and pruned ones lose their hashes', async () => {
  const now = Math.floor(Date.now() / MINUTE) * MINUTE
  const stamps = [now - 30 * HOUR, now - 25 * HOUR, now - 23 * HOUR, now - 10 * HOUR, now - MINUTE]

  for (const stamp of stamps) {
    db.sortedSetAdd('mi:server:3:pings', stamp, stamp)
    db.setObject(`mi:server:3:ping:${stamp}`, { tps: 20, count: 1 })
  }

  await call(Servers.setServerStatus, '3', { players: '[]', tps: 20 }, now)

  const kept = await call(db.getSortedSetRange, 'mi:server:3:pings', 0, -1)
  assert.deepStrictEqual(kept.map(Number), [now - 23 * HOUR, now - 10 * HOUR, now - MINUTE, now])
  assert(!has(`mi:server:3:ping:${now - 30 * HOUR}`) && !has(`mi:server:3:ping:${now - 25 * HOUR}`))
  // Ten hours back is more than the 8.8 hours the seconds-for-milliseconds bug kept.
  assert(has(`mi:server:3:ping:${now - 10 * HOUR}`))
})

test('each ping stores its player count, from the list or a Server List Ping', async () => {
  const now = Math.floor(Date.now() / MINUTE) * MINUTE

  await call(Servers.setServerStatus, '4', { players: JSON.stringify([{ name: 'a', id: '1' }, { name: 'b', id: '2' }]), tps: 19.5 }, now - MINUTE)
  await call(Servers.setServerStatus, '4', { players: JSON.stringify([{ name: 'a', id: '1' }]), onlinePlayers: 40, source: 'ping', tps: 0 }, now)

  assert.strictEqual(db.store.get(`mi:server:4:ping:${now - MINUTE}`).count, 2)
  assert.strictEqual(db.store.get(`mi:server:4:ping:${now}`).count, 40)
})

test('the graphs read only the count and TPS, and count older pings from their players', async () => {
  const now = Math.floor(Date.now() / MINUTE) * MINUTE

  // Stored before the count was: counted from the players.
  db.sortedSetAdd('mi:server:5:pings', now - 2 * MINUTE, now - 2 * MINUTE)
  db.setObject(`mi:server:5:ping:${now - 2 * MINUTE}`, { tps: '18', players: JSON.stringify([{ id: '1' }, { id: '2' }, { id: '3' }]) })
  db.sortedSetAdd('mi:server:5:pings', now - MINUTE, now - MINUTE)
  db.setObject(`mi:server:5:ping:${now - MINUTE}`, { tps: '500', count: '7', players: 'not read' })
  // Expired: its stamp is still listed.
  db.sortedSetAdd('mi:server:5:pings', now, now)
  // Out of the range.
  db.sortedSetAdd('mi:server:5:pings', now - 2 * HOUR, now - 2 * HOUR)
  db.setObject(`mi:server:5:ping:${now - 2 * HOUR}`, { tps: '20', count: '1' })

  const fields = []
  const getObjectsFields = db.getObjectsFields
  db.getObjectsFields = (keys, f, n) => { fields.push(f); return getObjectsFields(keys, f, n) }
  const readings = await call(Servers.getServerPingReadings, '5', now - HOUR)
  db.getObjectsFields = getObjectsFields

  assert.deepStrictEqual(readings.map(r => [r.timestamp, r.count, r.tps]), [[now - 2 * MINUTE, 3, 18], [now - MINUTE, 7, 0]])
  // The players are read only for the ping without a count.
  assert.deepStrictEqual(fields, [['tps', 'count'], ['players']])
})

test('charts are cached until a new reading comes', async () => {
  clearCache()
  const now = Math.floor(Date.now() / MINUTE) * MINUTE

  await call(Servers.setServerStatus, '6', { players: JSON.stringify([{ name: 'a', id: '1' }]), tps: 20 }, now - MINUTE)

  let reads = 0
  const getObjectsFields = db.getObjectsFields
  db.getObjectsFields = (...args) => { reads++; return getObjectsFields(...args) }

  const first = await call(drawLineGraph, 6, 60, PLAYERS)
  const again = await call(drawLineGraph, 6, 60, PLAYERS)
  assert.strictEqual(reads, 1)
  assert.deepStrictEqual(again, first)

  // Another graph or range is drawn on its own.
  await call(drawLineGraph, 6, 60, TPS)
  await call(drawLineGraph, 6, 30, PLAYERS)
  assert.strictEqual(reads, 3)

  await call(Servers.setServerStatus, '6', { players: JSON.stringify([{ name: 'a', id: '1' }, { name: 'b', id: '2' }]), tps: 20 }, now)
  const newer = await call(drawLineGraph, 6, 60, PLAYERS)
  assert.strictEqual(reads, 4)
  assert.deepStrictEqual(newer.points.map(p => p[3]), [1, 2])
  db.getObjectsFields = getObjectsFields
})

test('scoreboards keep only the latest entries, with checked names', async () => {
  const now = Date.now()
  await call(Servers.setScoreboard, '7', [
    { name: 'kills', displayname: 'Kills', entries: [{ id: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'Notch', score: 3 }, null, { id: 'x', name: 'jeb_', score: 9 }] },
    { name: ' bad name', entries: [] },
    { name: 'bad\nname', entries: [] },
    { name: 'two words', entries: [] },
    { name: 'a:b', entries: [] },
    { name: 'x'.repeat(65), entries: [] },
    null,
    { name: { toString: () => 'obj' }, entries: [] },
  ], now)

  assert.deepStrictEqual(keysOf('mi:server:7:').sort(), ['mi:server:7:objective:kills', 'mi:server:7:objective:two words', 'mi:server:7:objectives'])
  assert.deepStrictEqual(await call(db.getSortedSetRange, 'mi:server:7:objectives', 0, -1), ['kills', 'two words'])

  const entries = await call(Servers.getScoreboards, '7', 'kills', 10)
  assert.deepStrictEqual(entries.map(e => [e.name, e.id]), [['jeb_', 'x'], ['Notch', '069a79f444e94726a5befca90e38aaf5']])

  await assert.rejects(call(Servers.getScoreboards, '7', 'a:b', 10))

  // An objective no longer sent is unlisted after the ping expiry.
  db.sortedSetAdd('mi:server:7:objectives', now - 400 * 24 * HOUR, 'gone')
  await call(Servers.setScoreboard, '7', [], now)
  assert.deepStrictEqual(await call(db.getSortedSetRange, 'mi:server:7:objectives', 0, -1), ['kills', 'two words'])
})

test('chat keeps the newest messages that are read', async () => {
  for (let i = 0; i < Chat.MAX_CHATS + 5; i++) {
    await call(Chat.createChat, '8', { type: 'broadcast', message: `m${i}`, date: 1000 + i })
  }

  const members = await call(db.getSortedSetRange, 'mi:server:8:chat', 0, -1)
  assert.strictEqual(members.length, Chat.MAX_CHATS)
  assert.strictEqual(keysOf('mi:server:8:chat:').length, Chat.MAX_CHATS)

  const { chats } = await call(Chat.getChats, '8', Chat.MAX_CHATS)
  assert.strictEqual(chats[0].message, 'm5')
  assert.strictEqual(chats[chats.length - 1].message, `m${Chat.MAX_CHATS + 4}`)
})

test('slugs: one per server, the old one released, none for an empty one', async () => {
  await call(Servers.setSlug, '1', 'first')
  await call(Servers.setSlug, '1', 'second')
  assert.strictEqual(await call(Servers.getSidFromSlug, 'first'), null)
  assert.strictEqual(await call(Servers.getSlug, '1'), 'second')

  await call(Servers.setSlug, '1', '')
  assert.strictEqual(await call(Servers.getSlug, '1'), '')
  assert.deepStrictEqual(await call(db.getSortedSetRange, 'mi:servers:slugs', 0, -1), [])

  // Server 0's slug is taken too.
  await call(Servers.setSlug, '0', 'zero')
  await assert.rejects(call(Servers.isValidSlug, '1', 'zero'), /already used/)
  await call(Servers.isValidSlug, '0', 'zero')
  await call(Servers.isValidSlug, '1', '')
  await assert.rejects(call(Servers.isValidSlug, '1', 'abc'), /at least 4/)
})

test('deleting a server removes everything it stored, and nothing of others', async () => {
  const sid = 11
  const now = Date.now()
  db.sortedSetAdd('mi:servers', 1, '11')
  db.sortedSetAdd('mi:servers', 2, '1')
  db.setObject(`mi:server:${sid}:config`, { name: 'S', APIKey: 'k' })
  db.setObject(`mi:server:1:config`, { name: 'Other' })
  db.setObject(`mi:server:110:config`, { name: 'Other' })
  await call(Servers.setSlug, sid, 'eleven')
  await call(Servers.setSlug, 1, 'one!')
  await call(Servers.setServerStatus, String(sid), { players: '[]', tps: 20 }, now)
  await call(Servers.setServerPlayers, String(sid), [{ name: 'a', id: '1', playtime: 5 }], now)
  await call(Servers.setScoreboard, String(sid), [{ name: 'kills', entries: [] }], now)
  await call(Chat.createChat, String(sid), { type: 'broadcast', message: 'hi' })
  db.sortedSetAdd(`mi:server:${sid}:ranks`, 1, 'vip')
  db.sortedSetAdd(`mi:server:${sid}:rank:vip:members`, 0, '1:a')
  db.sortedSetAdd(`mi:server:${sid}:linked-ranks`, 0, 'vip')
  db.sortedSetAdd(`mi:server:${sid}:votes`, now, '2026-01-01')
  db.setObject(`mi:server:${sid}:votes:2026-01-01`, { x: 1 })
  db.sortedSetAdd(`mi:server:${sid}:latencies`, now, `${now}:5`)

  assert(keysOf(`mi:server:${sid}:`).length > 10)

  await h.call(Servers.deleteServer, { sid: String(sid) })

  assert.deepStrictEqual(keysOf(`mi:server:${sid}:`), [])
  assert(!has(`mi:server:${sid}`))
  assert.deepStrictEqual(await call(db.getSortedSetRange, 'mi:servers', 0, -1), ['1'])
  assert.deepStrictEqual(await call(db.getSortedSetRange, 'mi:servers:slugs', 0, -1), ['zero', 'one!'])
  assert.strictEqual(await call(Servers.getSidFromSlug, 'eleven'), null)
  assert(has('mi:server:1:config') && has('mi:server:110:config'))
})

test('stale pings and scoreboard snapshots are removed once', async () => {
  const now = Date.now()
  db.setObject(`mi:server:12:ping:${now - 30 * HOUR}`, { tps: 20 })
  db.setObject(`mi:server:12:ping:${now - HOUR}`, { tps: 20 })
  db.sortedSetAdd('mi:server:12:objective:kills:timestamps', now, now)
  db.sortedSetAdd(`mi:server:12:objective:kills:timestamp:${now}`, 1, 'x')
  db.setObject('mi:server:12:objective:kills', { entriesJSON: '[]' })

  assert.strictEqual(await call(Servers.removeStaleData), 3)
  assert(!has(`mi:server:12:ping:${now - 30 * HOUR}`) && has(`mi:server:12:ping:${now - HOUR}`))
  assert.deepStrictEqual(keysOf('mi:server:12:objective'), ['mi:server:12:objective:kills'])

  // Not again.
  db.setObject(`mi:server:12:ping:${now - 30 * HOUR}`, { tps: 20 })
  assert.strictEqual(await call(Servers.removeStaleData), 0)
})

test('a long chat history of an older version is pruned a part at a time', async () => {
  const key = 'mi:server:18:chat'
  const times = Array.from({ length: 12000 }, (x, i) => i + 1)
  db.sortedSetAdd(key, times, times)

  const largest = []
  const { deleteAll } = db
  db.deleteAll = (keys, next) => { largest.push(keys.length); deleteAll(keys, next) }
  const left = []
  for (let i = 0; i < 4; i++) {
    await call(Chat.pruneChats, '18')
    left.push((await call(db.getSortedSetRange, key, 0, -1)).length)
  }
  db.deleteAll = deleteAll

  assert.deepStrictEqual(left, [7000, 2000, 200, 200])
  assert.strictEqual(Math.max(...largest), 5000)
  // The newest are the ones kept.
  assert.strictEqual((await call(db.getSortedSetRange, key, 0, 0))[0], '11801')
})
