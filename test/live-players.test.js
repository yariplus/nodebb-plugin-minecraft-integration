// What joins, quits and statuses store and send when they come close
// together: the players online, their playtimes, and the graphs' readings.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted } = h
const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')
const Players = h.load('lib/players')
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

// Quits of players the forum doesn't show, such as staff who are hidden.
const NOTCH = '069a79f444e94726a5befca90e38aaf5'
const members = sid => db.getSortedSetRange(`mi:server:${sid}:players`, 0, -1)
const quits = () => emitted.filter(e => e.ev === 'mi.PlayerQuit').map(e => [e.d.player.name, e.d.player.id, e.d.onlinePlayers])
const seen = async () => { await h.tick(); return (await h.call(Players.getPlayersSeenSince, 0)).map(player => player.name).sort() }
const fresh = async sid => {
  await h.tick()
  await db.deleteAll([`mi:server:${sid}`, `mi:server:${sid}:players`, `mi:server:${sid}:instances`, 'mi:players:seen', 'mi:players:seen:names', 'mi:players:seen:byname', `yuuid:${STEVE}`, 'mi:name:Notch', 'mi:name:pocket:Pocket_Pete'])
  await db.setObject(`mi:server:${sid}:config`, { name: sid })
  emitted.length = 0
}
// Mojang knows only Notch. Each question asked is noted.
const mojang = (t, whileAsked = async () => {}) => {
  const asked = []
  const { fetch } = global
  t.after(() => { global.fetch = fetch })
  global.fetch = async url => {
    asked.push(String(url))
    await whileAsked()
    return new global.Response(JSON.stringify({ id: NOTCH, name: 'Notch' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return asked
}

test('the quit of a player who is not listed is told to nobody and not stored', async t => {
  await fresh('4')
  const asked = mojang(t)
  // Copied, without the empty sets that reading makes in the harness.
  const stored = () => Object.fromEntries([...db.store]
    .filter(([key, value]) => !(value instanceof Map && !value.size))
    .map(([key, value]) => [key, value && typeof value === 'object' ? (value[Symbol.iterator] ? [...value] : { ...value }) : value]))
  // Known from a join, and hidden since.
  await join('4', '.Steve', STEVE, { playtime: 1000, prefix: '[A]' })
  await status('4', [{ name: '.Alex', id: ALEX }])
  await h.tick()
  await db.deleteAll(['mi:players:seen', 'mi:players:seen:names', 'mi:players:seen:byname'])
  const before = stored()
  emitted.length = 0

  await quit('4', '.Steve', STEVE, { playtime: 5000, prefix: '[B]' })
  await quit('4', 'Notch', NOTCH)
  await quit('4', 'Pocket_Pete', POCKET, { pocket: true })
  // Listed, but on another server.
  await quit('5', '.Alex', ALEX)
  await h.tick()

  assert.deepStrictEqual(emitted, [])
  assert.deepStrictEqual(await seen(), [])
  assert.deepStrictEqual(stored(), before)
  assert.deepStrictEqual(asked, [])

  await assert.rejects(quit('4', 'bad:name', STEVE), /quit\(\)/)
})

test('the quit of a player listed by a status counts, once', async () => {
  await fresh('4')
  await status('4', [{ name: '.Steve', id: STEVE }, { name: '.Alex', id: ALEX }])
  await h.tick()
  await db.deleteAll(['mi:players:seen', 'mi:players:seen:names'])

  await Promise.all([quit('4', '.Steve', STEVE), quit('4', '.Steve', STEVE)])
  assert.deepStrictEqual(quits(), [['.Steve', STEVE, 1]])
  assert.deepStrictEqual(await seen(), ['.Steve'])
  assert.deepStrictEqual(await members('4'), [`.Alex:${ALEX}`])
})

test('a player listed under another name or an older form of the id quits with the name shown', async () => {
  const dashed = '00000000-0000-0000-0009-000000000001'
  for (const member of [`.steve:${STEVE}`, `.Old_name:${STEVE}`, `.steve:${dashed}`]) {
    await fresh('4')
    await db.sortedSetAdd('mi:server:4:players', 0, member)
    await quit('4', '.Steve', STEVE)
    const name = member.split(':')[0]
    assert.deepStrictEqual(quits(), [[name, STEVE, 0]])
    assert.deepStrictEqual(await members('4'), [])
    assert.deepStrictEqual(await seen(), [name])
  }

  // The same name with another id is another player.
  await fresh('4')
  await db.sortedSetAdd('mi:server:4:players', 0, `.Steve:${ALEX}`)
  await quit('4', '.Steve', STEVE)
  assert.deepStrictEqual([quits(), await members('4')], [[], [`.Steve:${ALEX}`]])
})

test('a quit comes after the status sent before it, and not after one that already dropped the player', async t => {
  await fresh('4')
  await Promise.all([status('4', [{ name: '.Steve', id: STEVE }]), quit('4', '.Steve', STEVE)])
  assert.deepStrictEqual([quits(), await members('4')], [[['.Steve', STEVE, 0]], []])

  await fresh('4')
  await db.sortedSetAdd('mi:server:4:players', 0, `.Steve:${STEVE}`)
  await Promise.all([status('4', []), quit('4', '.Steve', STEVE)])
  assert.deepStrictEqual([quits(), await seen()], [[], []])
})

test('a listed player quits at once, whatever Mojang answers', async t => {
  const { fetch } = global
  t.after(() => { global.fetch = fetch })
  let asked = 0
  const answers = {
    down: async () => { throw new Error('Mojang is down') },
    unknown: async () => new global.Response('', { status: 404 }),
    another: async () => new global.Response(JSON.stringify({ id: ALEX, name: 'Notch' })),
  }

  for (const [name, answer] of Object.entries(answers)) {
    global.fetch = () => { asked++; return answer() }
    await fresh('4')
    await status('4', [{ name: 'Notch', id: NOTCH }])
    asked = 0
    await quit('4', 'Notch', NOTCH)
    assert.deepStrictEqual([quits(), await members('4'), asked], [[['Notch', NOTCH, 0]], [], 0], name)
  }
})

test('a proxy\'s listed player quits, and one no longer listed is quietly forgotten', async () => {
  await fresh('4')
  const steve = { name: '.Steve', id: STEVE }
  const alex = { name: '.Alex', id: ALEX }
  await status('4', [steve], { instance: 'proxy-a' })
  await status('4', [alex], { instance: 'proxy-b' })
  await quit('4', '.Steve', STEVE, { instance: 'proxy-b' })
  assert.deepStrictEqual(quits(), [['.Steve', STEVE, 1]])

  // Only the stored players of an instance still have this one.
  await h.call((d, n) => Servers.addInstancePlayer('4', 'proxy-a', steve, n))
  emitted.length = 0
  await quit('4', '.Steve', STEVE)
  assert.deepStrictEqual(quits(), [])
  await status('4', [alex], { instance: 'proxy-b' })
  assert.deepStrictEqual(await members('4'), [`.Alex:${ALEX}`])
})

test('a stop that names a player who is not listed does not tell who it is', async () => {
  await fresh('4')
  await status('4', [{ name: '.Alex', id: ALEX }])
  emitted.length = 0
  await h.call(C.stop, { sid: '4', players: [{ id: STEVE, name: '.Steve' }, ALEX] })
  assert.deepStrictEqual(quits(), [['.Alex', ALEX, 0]])
  assert(!(await seen()).includes('.Steve') && !JSON.stringify(emitted).includes('.Steve'))
})
