// Proxies list the servers behind them (#15).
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

test('a proxy lists its servers with their player counts', async () => {
  db.sortedSetAdd('mi:servers', 0, '0')
  db.setObject('mi:server:0:config', { name: 'Proxy', address: 'x' })
  await h.tick()

  await h.call(C.status, {
    sid: '0', timestamp: Date.now(), tps: 20, version: 'Velocity', name: 'P', motd: 'm', onlinePlayers: 2, maxPlayers: 10, plugins: [], mods: [],
    players: [
      { name: 'Notch', id: '069a79f4-44e9-4726-a5be-fca90e38aaf5', server: 'lobby' },
      { name: 'jeb_', id: '853c80ef-3c37-49fd-aa49-938b674adae6', server: '<b>survival</b>' },
    ],
    servers: ['lobby', '<b>survival</b>', 'creative', 5, null],
  })
  await h.tick(300)
  db.setObjectField('mi:server:0', 'lastPing', Date.now())

  const st = await status('0')
  assert(st.isProxy)
  assert.deepStrictEqual(st.servers, [{ name: 'lobby', players: 1 }, { name: '<b>survival</b>', players: 1 }, { name: 'creative', players: 0 }])
  assert(!('serverList' in st) && !('playersJSON' in st))

  // The widget shows the names as text.
  const widget = await h.call(Status.render, { ...st })
  const html = await benchpress.compileRender(fs.readFileSync(path.join(h.dir, 'public/templates/widgets/status.tpl'), 'utf8'), widget)
  assert(html.includes('&lt;b&gt;survival') && !html.includes('<b>survival') && html.includes('creative'))
})

test('a server that is not a proxy has no server list', async () => {
  db.setObject('mi:server:1:config', { name: 'S', address: 'x' })
  await h.call(C.status, { sid: '1', timestamp: Date.now(), players: [{ name: 'Notch', id: '069a79f4-44e9-4726-a5be-fca90e38aaf5' }], plugins: [], mods: [] })

  const st = await status('1')
  assert.strictEqual(st.isProxy, false)
  assert.deepStrictEqual(st.servers, [])
})

// The proxies of a network can share an API key, each sending its own players.
const NOTCH = { name: 'Notch', id: '069a79f4-44e9-4726-a5be-fca90e38aaf5', server: 'lobby' }
const JEB = { name: 'jeb_', id: '853c80ef-3c37-49fd-aa49-938b674adae6', server: 'survival' }

const proxyStatus = (sid, instance, players, servers) => h.call(C.status, {
  sid, instance, timestamp: Date.now(), version: 'Velocity', name: 'P', motd: 'm', onlinePlayers: players.length, maxPlayers: 10, plugins: [], mods: [],
  players: players.map(player => ({ ...player })), servers,
})
const online = async sid => {
  db.setObjectField(`mi:server:${sid}`, 'lastPing', Date.now())
  const st = await status(sid)
  return { names: st.players.map(player => player.name).sort(), count: st.onlinePlayers, servers: st.servers }
}

test('proxies sharing an API key show the players of all of them', async () => {
  db.setObject('mi:server:10:config', { name: 'Network', address: 'x' })

  await proxyStatus('10', 'proxy-a', [NOTCH], ['lobby'])
  await proxyStatus('10', 'proxy-b', [JEB], ['survival'])
  let st = await online('10')
  assert.deepStrictEqual(st.names, ['Notch', 'jeb_'])
  assert.strictEqual(st.count, 2)
  assert.deepStrictEqual(st.servers, [{ name: 'lobby', players: 1 }, { name: 'survival', players: 1 }])

  // Each proxy's next status replaces only its own players.
  await proxyStatus('10', 'proxy-a', [], ['lobby'])
  st = await online('10')
  assert.deepStrictEqual(st.names, ['jeb_'])

  // Proxies that each report the whole network, as with ValioBungee, list each player once.
  await proxyStatus('10', 'proxy-a', [NOTCH, JEB], ['lobby', 'survival'])
  await proxyStatus('10', 'proxy-b', [NOTCH, JEB], ['lobby', 'survival'])
  st = await online('10')
  assert.deepStrictEqual(st.names, ['Notch', 'jeb_'])
  assert.strictEqual(st.count, 2)
})

test('a proxy that stopped reporting is dropped', async () => {
  db.setObject('mi:server:11:config', { name: 'Network', address: 'x' })
  db.setObjectField('mi:server:11:instances', 'gone', JSON.stringify({ time: Date.now() - 10 * 60 * 1000, players: [{ ...JEB, id: JEB.id.replace(/-/g, '') }], servers: ['old'] }))
  db.setObjectField('mi:server:11:instances', 'broken', 'not json')

  await proxyStatus('11', 'proxy-a', [NOTCH], ['lobby'])
  const st = await online('11')
  assert.deepStrictEqual(st.names, ['Notch'])
  assert.deepStrictEqual(st.servers, [{ name: 'lobby', players: 1 }])
  assert.deepStrictEqual(Object.keys(db.store.get('mi:server:11:instances')), ['proxy-a'])
})

test('a status without an instance replaces the players, as before', async () => {
  db.setObject('mi:server:12:config', { name: 'S', address: 'x' })

  await proxyStatus('12', undefined, [NOTCH], [])
  await proxyStatus('12', undefined, [JEB], [])
  assert.deepStrictEqual((await online('12')).names, ['jeb_'])
  assert(!db.store.has('mi:server:12:instances'))

  // An instance id that isn't one is ignored.
  await proxyStatus('12', 'bad id!'.repeat(20), [NOTCH], [])
  assert(!db.store.has('mi:server:12:instances'))
})

test('a join adds to its proxy\'s players, and a quit removes the player from every proxy', async () => {
  db.setObject('mi:server:13:config', { name: 'Network', address: 'x' })
  await proxyStatus('13', 'proxy-a', [NOTCH], ['lobby'])
  await proxyStatus('13', 'proxy-b', [NOTCH], ['lobby'])

  await h.call((d, n) => Servers.addInstancePlayer('13', 'proxy-b', { id: JEB.id.replace(/-/g, ''), name: 'jeb_' }, n))
  // A status from the other proxy before proxy-b's next one keeps the new player.
  await proxyStatus('13', 'proxy-a', [NOTCH], ['lobby'])
  assert.deepStrictEqual((await online('13')).names, ['Notch', 'jeb_'])

  await h.call((d, n) => Servers.removeInstancePlayer('13', [NOTCH.id.replace(/-/g, '')], n))
  await proxyStatus('13', 'proxy-b', [JEB], ['lobby'])
  assert.deepStrictEqual((await online('13')).names, ['jeb_'])
})

test('the player limit of proxies sharing an API key is the sum of theirs', async () => {
  db.setObject('mi:server:14:config', { name: 'Network', address: 'x' })
  const limited = (instance, maxPlayers) => h.call(C.status, {
    sid: '14', instance, timestamp: Date.now(), version: 'Velocity', players: [], plugins: [], mods: [], servers: [], maxPlayers,
  })
  const max = async () => { db.setObjectField('mi:server:14', 'lastPing', Date.now()); return parseInt((await status('14')).maxPlayers, 10) }

  await limited('proxy-a', 100)
  assert.strictEqual(await max(), 100)
  await limited('proxy-b', 50)
  assert.strictEqual(await max(), 150)

  // A proxy's next status replaces its own limit, whichever reports.
  await limited('proxy-a', 200)
  await limited('proxy-b', 50)
  assert.strictEqual(await max(), 250)

  // A limit that isn't a number counts as none.
  await limited('proxy-b', 'lots')
  assert.strictEqual(await max(), 200)

  // A proxy that stopped reporting no longer counts.
  const stored = JSON.parse(db.store.get('mi:server:14:instances')['proxy-b'])
  db.setObjectField('mi:server:14:instances', 'proxy-b', JSON.stringify({ ...stored, maxPlayers: 50, time: Date.now() - 10 * 60 * 1000 }))
  await limited('proxy-a', 200)
  assert.strictEqual(await max(), 200)
})
