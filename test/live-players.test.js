// What joins, quits and statuses store and send when they come close
// together: the players online, their playtimes, and the graphs' readings.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted } = h
const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')
const Sockets = h.load('lib/sockets')
const { GRAPH } = h.load('lib/widgets/tps-graph')

const STEVE = '00000000000000000009000000000001'
const ALEX = '00000000000000000009000000000002'
const POCKET = 'd'.repeat(32)

const online = async sid => (await h.call((d, n) => Servers.getServerStatus(sid, n))).players.map(player => player.name)
const status = (sid, players, extra) => h.call(C.status, { sid, name: 'S', tps: '20.0', players, onlinePlayers: players.length, maxPlayers: 20, plugins: [], mods: [], ...extra })
const join = (sid, name, id, extra) => h.call(C.join, { sid, name, id, displayName: name, ...extra })
const quit = (sid, name, id, extra) => h.call(C.quit, { sid, name, id, ...extra })

test.before(async () => {
  for (const sid of ['0', '1', '2', '3']) {
    db.sortedSetAdd('mi:servers', Number(sid), sid)
    db.setObject(`mi:server:${sid}:config`, { name: sid })
  }
  await h.tick()
})

test('a status held back does not bring back a player who has left', async () => {
  Sockets.throttle.interval = 100
  await join('0', '.Steve', STEVE)
  await join('0', '.Alex', ALEX)
  const both = [{ name: '.Steve', id: STEVE }, { name: '.Alex', id: ALEX }]
  await status('0', both)
  // Within the interval, as a network's proxy and backends send theirs.
  await status('0', both)
  await quit('0', '.Alex', ALEX)
  await h.tick(200)

  const sent = emitted.filter(e => ['mi.status', 'mi.PlayerQuit'].includes(e.ev))
  assert.deepStrictEqual(sent.map(e => (e.ev === 'mi.status' ? e.d.players.map(player => player.name).sort().join() : `-${e.d.player.name}`)), ['.Alex,.Steve', '-.Alex', '.Steve'])
})

test('a pocket player who joins between two statuses is counted once', async () => {
  const player = { name: 'Pocket_Pete', id: POCKET }
  await status('1', [player], { pocket: true })
  await join('1', player.name, player.id, { pocket: true })
  assert.deepStrictEqual(await online('1'), ['Pocket_Pete'])

  emitted.length = 0
  await quit('1', player.name, player.id, { pocket: true })
  assert.deepStrictEqual(await online('1'), [])
  assert.deepStrictEqual(emitted.find(e => e.ev === 'mi.PlayerQuit').d, { sid: '1', player: { id: `pocket:${POCKET}`, name: 'Pocket_Pete' }, onlinePlayers: 0 })
})

test('a player\'s playtime and prefix follow the statuses and the quit', async () => {
  const stored = () => db.getObject(`yuuid:${STEVE}`)
  await join('2', '.Steve', STEVE, { playtime: 60000, prefix: '[A]' })
  await status('2', [{ name: '.Steve', id: STEVE, playtime: 120000, prefix: '' }, { name: '.Never_joined', id: 'c'.repeat(32), playtime: 5 }])
  await h.tick()
  assert.deepStrictEqual([(await stored()).playtime, (await stored()).prefix], [120000, ''])

  await quit('2', '.Steve', STEVE, { playtime: 150000 })
  await h.tick()
  assert.strictEqual(String((await stored()).playtime), '150000')

  // Deleted in the ACP while online, or never joined: not made again.
  await db.delete(`yuuid:${STEVE}`)
  await status('2', [{ name: '.Steve', id: STEVE, playtime: 180000 }])
  await h.tick()
  assert(!db.store.has(`yuuid:${STEVE}`) && !db.store.has(`yuuid:${'c'.repeat(32)}`))
})

test('only the server a player joined last changes what is stored of them', async () => {
  const stored = async () => { await h.tick(); const { displayName, playtime } = await db.getObject(`yuuid:${ALEX}`); return `${displayName} ${playtime}` }
  // Server 1 is the proxy, with an entry of its own, in front of 2 and 0.
  await join('1', '.Alex', ALEX, { instance: 'proxy-1' })
  await join('2', '.Alex', ALEX, { instance: 'two', displayName: '[King] Alex', playtime: 1000 })
  await status('2', [{ name: '.Alex', id: ALEX, displayName: '[King] Al', playtime: 2000 }])
  await status('1', [{ name: '.Alex', id: ALEX, displayName: '.Alex', server: 'two' }])
  assert.strictEqual(await stored(), '[King] Al 2000')

  // Changes servers: the new one's join comes before the old one's quit.
  await join('0', '.Alex', ALEX, { instance: 'zero', displayName: 'Al', playtime: 50 })
  await quit('2', '.Alex', ALEX, { displayName: '[King] Al', playtime: 2500 })
  assert.strictEqual(await stored(), 'Al 50')

  // A server that shuts down sends its players' joins again, as quits.
  await status('0', [{ name: '.Alex', id: ALEX, displayName: 'Al', playtime: 90 }])
  await quit('0', '.Alex', ALEX, { instance: 'zero', displayName: 'Al', playtime: 50 })
  assert.strictEqual(await stored(), 'Al 90')
})

test('a player deleted in the ACP is off the lists of play times and scores', async () => {
  const { deletePlayer } = h.load('lib/players')
  await status('0', [{ name: '.Steve', id: STEVE, playtime: 5 }, { name: '.Alex', id: ALEX, playtime: 7 }], { objectives: [{ name: 'kills', entries: [{ id: STEVE, name: '.Steve', score: 3 }, { id: ALEX, name: '.Alex', score: 2 }] }] })
  await h.tick()

  await h.call(deletePlayer, { id: STEVE })
  assert.deepStrictEqual((await h.call((d, n) => Servers.getTopPlayersByPlaytimes('0', 5, n))).map(player => player.id), [ALEX])
  assert.deepStrictEqual((await h.call((d, n) => Servers.getScoreboards('0', 'kills', 5, n))).map(player => player.id), [ALEX])
})

test('the TPS graph of a network shows its slowest backend, and nothing where nobody can tell', async () => {
  const readings = () => h.call((d, n) => GRAPH.readings('3', 60, 0, n))
  const proxy = () => status('3', [], { tps: undefined, instance: 'proxy-1' })
  const backend = (instance, tps) => h.call(C.backendStatus, { sid: '3', instance, server: instance, name: instance, tps, plugins: [], mods: [] })

  await proxy()
  assert.deepStrictEqual(await readings(), [])
  assert.strictEqual((await h.call((d, n) => Servers.getServerPings('3', 0, n)))[0].tps, null)

  await backend('lobby', '19.9'); await backend('survival', '12.34')
  await proxy()
  assert.deepStrictEqual((await readings()).map(point => point.value), [12.3])

  // A Server List Ping has no TPS. A server that is offline has 0.
  const earlier = (Math.floor(Date.now() / 60000) - 10) * 60000
  const store = values => h.call((d, n) => Servers.setServerStatus('3', { sid: '3', ...values }, earlier, n))
  await store({ source: 'ping', onlinePlayers: 3 })
  assert.deepStrictEqual((await readings()).map(point => point.value), [12.3])
  await store({})
  assert.deepStrictEqual((await readings()).map(point => point.value), [0, 12.3])
})
