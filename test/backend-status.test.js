// A server behind a proxy that shares its API key reports what the proxy
// can't know, in a backendStatus (#186).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db } = h
const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')
const Status = h.load('lib/widgets/status')

const status = sid => h.call((d, n) => Servers.getServerStatus(sid, n))
const online = sid => db.setObjectField(`mi:server:${sid}`, 'lastPing', Date.now())

const NOTCH = { name: 'Notch', id: '069a79f4-44e9-4726-a5be-fca90e38aaf5', server: 'lobby' }

const proxyStatus = (sid, extra) => h.call(C.status, {
  sid, instance: 'proxy-1', timestamp: Date.now(), version: 'Velocity 4.3.1', name: 'P', motd: 'Proxy MOTD', icon: 'data:image/png;base64,AAAA',
  onlinePlayers: 1, maxPlayers: 50, plugins: [{ name: 'nodebbintegration', version: '1' }], mods: [],
  players: [{ ...NOTCH }], servers: ['lobby', 'survival'], ...extra,
})

const backendStatus = (sid, instance, extra) => h.call(C.backendStatus, {
  sid, instance, timestamp: Date.now(), server: 'lobby', name: 'Lobby', tps: '19.5', gametype: 'FLAT', map: 'world',
  plugins: [{ name: 'LuckPerms', version: '5.4' }, { name: 'nodebbintegration', version: '1' }],
  objectives: [{ name: 'kills', displayname: 'Kills', criteria: 'dummy', entries: [{ id: NOTCH.id, name: 'Notch', score: 3 }] }],
  placeholders: { server_name: 'Lobby', motd: 'not this one' },
  ...extra,
})

const setup = sid => {
  db.sortedSetAdd('mi:servers', 0, sid)
  db.setObject(`mi:server:${sid}:config`, { name: 'Network', address: 'x' })
}

test('a backend adds its details and leaves the proxy\'s alone', async () => {
  setup('1')
  await proxyStatus('1', { placeholders: { motd: 'Proxy MOTD' } })
  online('1')
  await backendStatus('1', 'paper-1', { players: [], maxPlayers: 1, motd: 'Backend', version: 'Paper', servers: ['other'] })
  online('1')

  const st = await status('1')
  // Kept from the proxy, whatever the backend sent.
  assert.strictEqual(st.motd, 'Proxy MOTD')
  assert.strictEqual(st.maxPlayers, 50)
  assert.strictEqual(st.version, 'Velocity 4.3.1')
  assert.deepStrictEqual(st.players.map(p => p.name), ['Notch'])

  // Posts show the backend's placeholders too.
  const { getPlaceholdersSocket } = h.load('lib/placeholders')
  assert.deepStrictEqual((await h.call(getPlaceholdersSocket, { sids: ['1'] }))['1'], st.placeholders)
  assert.strictEqual(st.placeholders.server_name, 'Lobby')

  // Beside its server in the proxy's list.
  assert.deepStrictEqual(st.servers, [
    { name: 'lobby', players: 1, tps: '19.5', gametype: 'FLAT', map: 'world' },
    { name: 'survival', players: 0 },
  ])
  assert.deepStrictEqual(st.backends, [{ instance: 'paper-1', server: 'lobby', name: 'Lobby', tps: '19.5', gametype: 'FLAT', map: 'world' }])

  // A proxy has no TPS of its own.
  assert.strictEqual(st.tps, '19.5')

  // The proxy's placeholder of a name wins.
  assert.deepStrictEqual(st.placeholders, { motd: 'Proxy MOTD', server_name: 'Lobby' })

  // Plugins once each.
  assert.deepStrictEqual(st.pluginList.map(p => p.name), ['LuckPerms', 'nodebbintegration'])
  assert.strictEqual(st.hasPlugins, true)

  // Its scoreboard is the server's.
  const entries = await h.call((d, n) => Servers.getScoreboards('1', 'kills', 10, n))
  assert.strictEqual(entries[0].score, 3)

  // The widget shows the TPS beside the server.
  const widget = await h.call(Status.render, { ...st })
  const html = await benchpress.compileRender(fs.readFileSync(path.join(h.dir, 'public/templates/minecraft-integration/widgets/status.tpl'), 'utf8'), widget)
  assert(/lobby<\/span> <span class="opacity-75">\(<span class="mi-proxy-server-players">1<\/span>\)<\/span> <span class="opacity-75 mi-proxy-server-tps" title="world">TPS 19.5/.test(html))
})

test('a backend whose name the proxy doesn\'t list shows as a server of its own', async () => {
  setup('2')
  await proxyStatus('2')
  online('2')
  await backendStatus('2', 'paper-2', { server: '', name: 'My Paper' })

  const st = await status('2')
  assert.deepStrictEqual(st.servers.map(s => [s.name, s.uncounted || false, s.tps]), [['lobby', false, undefined], ['survival', false, undefined], ['My Paper', true, '19.5']])

  const widget = await h.call(Status.render, { ...st })
  const html = await benchpress.compileRender(fs.readFileSync(path.join(h.dir, 'public/templates/minecraft-integration/widgets/status.tpl'), 'utf8'), widget)
  assert(html.includes('My Paper</span> <span class="opacity-75 mi-proxy-server-tps"'))
})

test('the lowest TPS of several backends is the server\'s', async () => {
  setup('3')
  await proxyStatus('3')
  online('3')
  await backendStatus('3', 'paper-a', { tps: '20.00' })
  await backendStatus('3', 'paper-b', { server: 'survival', tps: '12.25' })

  const st = await status('3')
  assert.strictEqual(st.tps, '12.25')
  assert.deepStrictEqual(st.servers.map(s => s.tps), ['20.00', '12.25'])
})

test('a backend that stops loses its details, and the proxy keeps its players', async () => {
  setup('4')
  await proxyStatus('4')
  online('4')
  await backendStatus('4', 'paper-4')
  await h.call(C.stop, { sid: '4', instance: 'paper-4' })

  const st = await status('4')
  assert.deepStrictEqual(st.backends, [])
  assert.deepStrictEqual(st.servers, [{ name: 'lobby', players: 1 }, { name: 'survival', players: 0 }])
  assert.deepStrictEqual(st.players.map(p => p.name), ['Notch'])
  assert.strictEqual(st.maxPlayers, 50)

  // The proxy stopping still takes its players.
  await h.call(C.stop, { sid: '4', instance: 'proxy-1' })
  assert.deepStrictEqual((await status('4')).players, [])
})

test('a backend not heard from in two minutes is gone', async () => {
  setup('5')
  await proxyStatus('5')
  online('5')
  db.setObjectField('mi:server:5:backends', 'paper-5', JSON.stringify({ time: Date.now() - 3 * 60 * 1000, server: 'lobby', tps: '20' }))

  const st = await status('5')
  assert.deepStrictEqual(st.backends, [])

  // Its report is removed when another backend sends one.
  await backendStatus('5', 'paper-6')
  assert.deepStrictEqual(Object.keys(db.store.get('mi:server:5:backends')), ['paper-6'])
})

test('hidden plugins stay hidden, and an offline server shows no backends', async () => {
  setup('6')
  db.setObjectField('mi:server:6:config', 'hidePlugins', '1')
  await proxyStatus('6')
  online('6')
  await backendStatus('6', 'paper-6')
  assert.deepStrictEqual((await status('6')).pluginList, [])

  db.setObjectField('mi:server:6', 'lastPing', Date.now() - 60 * 1000)
  const st = await status('6')
  assert.deepStrictEqual(st.backends, [])
  assert(!st.servers.some(s => s.tps))
})

test('a backend status needs an instance id', async () => {
  setup('7')
  await assert.rejects(backendStatus('7', undefined))
  await assert.rejects(backendStatus('7', 'not valid!'))
})
