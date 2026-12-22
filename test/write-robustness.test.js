// What a Minecraft server writes: malformed events (#198), the forum's
// clock (#216), Bedrock players of Floodgate (#217) and a stop that names
// its players (#237).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted, stubs } = h
stubs['./src/user'] = {
  getUserFields: (uid, fields, next) => setImmediate(() => next(null, null)),
  getUsersFields: async uids => uids.map(() => ({})),
  notifications: { getUnreadCount: async () => 0 },
}

// Each status is sent to the pages at once here.
h.load('lib/sockets').throttle.interval = 0

const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')
const M = h.load('lib/middleware')

const status = sid => h.call((d, n) => Servers.getServerStatus(sid, n))
const names = async sid => (await status(sid)).players.map(p => p.name).sort()

// Unhandled rejections stop NodeBB. None may happen here.
const rejections = []
process.on('unhandledRejection', err => rejections.push(err))

const NOTCH = { name: 'Notch', id: '069a79f4-44e9-4726-a5be-fca90e38aaf5' }
const JEB = { name: 'jeb_', id: '853c80ef-3c37-49fd-aa49-938b674adae6' }
// A Bedrock player as Floodgate lists them.
const BEDROCK = { name: '.Steve', id: '00000000-0000-0000-0009-01f3b4a5c6d7' }
const BEDROCK_ID = '0000000000000000000901f3b4a5c6d7'

test.before(async () => {
  for (const sid of ['0', '1', '2', '3']) {
    db.sortedSetAdd('mi:servers', parseInt(sid, 10), sid)
    db.setObject(`mi:server:${sid}:config`, { name: `S${sid}`, address: 'x', APIKey: `key${sid}` })
  }
  await h.tick()
})

test('a status with malformed players, plugins, mods, scoreboards and icon is stored without them', async () => {
  await h.call(C.status, {
    sid: '0',
    timestamp: Date.now(),
    players: [null, 5, { name: 3, id: 'a' }, { name: 'NoId' }, { ...NOTCH, playtime: 'lots' }, { name: 'Num', id: 1234 }],
    plugins: [null, 'x', {}, { name: 'LuckPerms', version: '5' }],
    mods: [{ name: null }, [], { name: 'fabric' }],
    objectives: [null, { name: 5 }, { name: 'kills', displayname: 'Kills', entries: [null, { id: 5, score: 1 }, { id: NOTCH.id, score: 2 }] }],
    icon: { not: 'text' },
  })
  db.setObjectField('mi:server:0', 'lastPing', Date.now())
  await h.tick()

  assert.deepStrictEqual(await names('0'), ['Notch', 'Num'])
  assert.deepStrictEqual((await h.call((d, n) => Servers.getServerPlugins('0', n))).map(p => p.name), ['LuckPerms'])
  assert.deepStrictEqual(JSON.parse(db.store.get('mi:server:0:objective:kills').entriesJSON).map(e => e.id), ['069a79f444e94726a5befca90e38aaf5'])
  // A playtime that is not a number is not stored.
  assert(!db.store.has('mi:server:0:players:playtime') || !db.store.get('mi:server:0:players:playtime').has('069a79f444e94726a5befca90e38aaf5'))
  assert.strictEqual(db.store.get('mi:server:0').icon, '')
  assert.deepStrictEqual(rejections, [])
})

test('an icon stored as something other than text does not throw', async () => {
  db.setObjectField('mi:server:1', 'icon', 12345)
  const icon = await h.call((d, n) => Servers.getServerIcon('1', n))
  assert.strictEqual(icon, '12345')
})

test('a socket write with an id that is not text is answered', async () => {
  const socket = { rooms: new Set(), handshake: { address: '127.0.0.1' }, join () {}, leave () {} }
  const write = (method, data) => new Promise(resolve => M.writeSocket.call({ method }, socket, data, (err, result) => resolve({ err, result })))

  let seen
  await write((data, next) => { seen = data.id; next() }, { key: 'key1', id: 12345 })
  assert.strictEqual(seen, '12345')

  // One that can't be made into text is left out, over HTTP too.
  for (const id of [{ toString: 1 }, ['a'], true, null]) {
    seen = 'none'
    await write((data, next) => { seen = data.id; next() }, { key: 'key1', id })
    assert.strictEqual(seen, undefined)

    const req = { body: { key: 'key1', id } }
    await new Promise(resolve => M.writeAPI(req, {}, resolve))
    assert.deepStrictEqual(req.body, { sid: '1' })
  }

  // A controller that throws gets an error answer.
  const { err } = await write(() => { throw new Error('boom') }, { key: 'key1' })
  assert.strictEqual(err.message, 'boom')
})

test('a busy server is not disconnected for the events it sends', async () => {
  // As NodeBB's src/middleware/ratelimit.js does it.
  const isFlooding = socket => {
    socket.callsPerSecond = socket.callsPerSecond || 0
    socket.callsPerSecond += 1
    return socket.callsPerSecond > 100
  }
  const connect = () => ({ rooms: new Set(), handshake: { address: '127.0.0.1' }, join () {}, leave () {} })
  const write = (socket, key) => new Promise(resolve => M.writeSocket.call({ method: (d, n) => n() }, socket, { key }, resolve))
  const countUntilFlood = socket => { let events = 0; while (!isFlooding(socket)) events++; return events }

  const server = connect()
  isFlooding(server)
  await write(server, 'key1')
  await write(server, 'key1')
  assert(Math.abs(countUntilFlood(server) - 4950) <= 1)
  // The next ten seconds.
  server.callsPerSecond = 0
  assert(Math.abs(countUntilFlood(server) - 5000) <= 1)

  const visitor = connect()
  await write(visitor, 'not a key')
  assert.strictEqual(countUntilFlood(visitor), 100)
})

test('the events of a connection are handled in the order they came', async () => {
  const socket = { rooms: new Set(), handshake: { address: '127.0.0.1' }, join () {}, leave () {} }
  const handled = []
  const write = (name, key) => new Promise(resolve => M.writeSocket.call({ method: (d, n) => { handled.push(name); n() } }, socket, { key }, err => { if (err) handled.push(name); resolve() }))

  // The database takes longest for the first.
  const { getObject } = db
  let wait = 40
  db.getObject = (key, next) => { setTimeout(getObject, wait, key, next); wait -= 15 }
  await Promise.all([write('one', 'key1'), write('two', 'key1'), write('three', 'not a key'), write('four', 'key1')])
  db.getObject = getObject

  assert.deepStrictEqual(handled, ['one', 'two', 'three', 'four'])
})

test('events NodeBB passes on in another order than they came are handled in the order they came', async t => {
  let noteEvent
  const socket = { rooms: new Set(), handshake: { address: '127.0.0.1' }, join () {}, leave () {}, prependAny: listener => { noteEvent = listener } }
  M.writeEvents.add('plugins.MinecraftIntegration.join')
  M.noteArrivals(socket)

  const handled = []
  const come = name => {
    const data = { key: 'key1' }
    noteEvent('plugins.MinecraftIntegration.join', data)
    return () => new Promise(resolve => M.writeSocket.call({ method: (d, n) => { handled.push(name); n() } }, socket, data, resolve))
  }

  const [one, two, three] = ['one', 'two', 'three'].map(come)
  await Promise.all([three(), one(), two()])
  assert.deepStrictEqual(handled, ['one', 'two', 'three'])

  // One that isn't passed on holds up the others for five seconds, and is
  // handled if it comes after all.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const [four, five] = ['four', 'five'].map(come)
  const waiting = five()
  await new Promise(resolve => setImmediate(resolve))
  assert.strictEqual(handled.length, 3)
  t.mock.timers.tick(5000)
  t.mock.timers.reset()
  await Promise.all([waiting, four()])
  assert.deepStrictEqual(handled.slice(3), ['five', 'four'])

  // What visitors send isn't noted.
  noteEvent('plugins.MinecraftIntegration.getGraph', { key: 'x' })
  noteEvent('plugins.MinecraftIntegration.join', null)
  noteEvent('user.x')
  await come('six')()
  assert.strictEqual(handled.pop(), 'six')
})

test('online status and graph minutes go by the forum\'s clock', async () => {
  // A server whose clock is ten minutes behind.
  const behind = Date.now() - 10 * 60 * 1000
  await h.call(C.status, { sid: '1', timestamp: behind, players: [], plugins: [], mods: [] })
  await h.call(C.ping, { sid: '1', timestamp: behind })
  assert((await status('1')).isServerOnline)

  const minute = Math.floor(Date.now() / 60000) * 60000
  assert(db.store.get('mi:server:1:pings').has(String(minute)) || db.store.get('mi:server:1:pings').has(String(minute - 60000)))
  assert(![...db.store.get('mi:server:1:pings').keys()].includes(String(Math.floor(behind / 60000) * 60000)))

  // A ping without a timestamp still counts.
  db.setObjectField('mi:server:1', 'lastPing', 0)
  await h.call(C.ping, { sid: '1' })
  assert((await status('1')).isServerOnline)
})

test('a Bedrock player of Floodgate joins and quits without a Mojang profile', async () => {
  await h.call(C.status, { sid: '2', timestamp: Date.now(), players: [], plugins: [], mods: [] })
  await h.call(C.ping, { sid: '2' })

  const reply = await h.call(C.join, { sid: '2', id: BEDROCK_ID, name: BEDROCK.name, displayName: 'Steve' })
  assert.deepStrictEqual(reply, { user: null })
  assert.deepStrictEqual(await names('2'), ['.Steve'])
  assert(emitted.some(e => e.ev === 'mi.PlayerJoin' && e.d.player.name === '.Steve' && !e.d.player.id.startsWith('pocket:')))
  // With how many are online, also when the player was listed already.
  await h.call(C.join, { sid: '2', id: BEDROCK_ID, name: BEDROCK.name, displayName: 'Steve' })
  assert.deepStrictEqual(emitted.filter(e => e.ev === 'mi.PlayerJoin').map(e => e.d.onlinePlayers), [1, 1])

  await h.call(C.quit, { sid: '2', id: BEDROCK_ID, name: BEDROCK.name })
  assert.deepStrictEqual(emitted.filter(e => e.ev === 'mi.PlayerQuit').map(e => e.d.onlinePlayers), [0])
  assert.deepStrictEqual(await names('2'), [])

  // A Java player whose name can't be checked is still refused.
  await assert.rejects(h.call(C.join, { sid: '2', id: '069a79f444e94726a5befca90e38aaf5', name: 'Notch', displayName: 'Notch' }))
  await assert.rejects(h.call(C.join, { sid: '2', id: 5, name: 'Notch', displayName: 'Notch' }), /join\(\)/)
})

test('a stop can name the players who quit with the server', async () => {
  await h.call(C.status, { sid: '3', timestamp: Date.now(), players: [{ ...NOTCH }, { ...JEB }, { ...BEDROCK }], plugins: [], mods: [] })
  await h.call(C.ping, { sid: '3' })
  assert.deepStrictEqual(await names('3'), ['.Steve', 'Notch', 'jeb_'])

  emitted.length = 0
  // Ids with or without dashes, or {id, name}.
  await h.call(C.stop, { sid: '3', players: [NOTCH.id, { id: BEDROCK_ID, name: '.Steve' }, null, 7] })
  assert.deepStrictEqual(await names('3'), ['jeb_'])
  assert.deepStrictEqual(emitted.filter(e => e.ev === 'mi.PlayerQuit').map(e => e.d.player.name).sort(), ['.Steve', 'Notch'])
  assert(emitted.some(e => e.ev === 'mi.status'))

  // With an instance, as a proxy of a network sends it.
  await h.call(C.status, { sid: '3', instance: 'proxy-a', timestamp: Date.now(), players: [{ ...JEB }], plugins: [], mods: [], servers: [] })
  await h.call(C.stop, { sid: '3', instance: 'proxy-a', players: [JEB.id] })
  assert.deepStrictEqual(await names('3'), [])

  await assert.rejects(h.call(C.stop, { sid: '3' }))
  await assert.rejects(h.call(C.stop, { sid: '3', players: new Array(1001).fill(NOTCH.id) }))
  assert.deepStrictEqual(rejections, [])
})
