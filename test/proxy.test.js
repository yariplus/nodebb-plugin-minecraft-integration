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
  const html = await benchpress.compileRender(fs.readFileSync(path.join(h.dir, 'public/templates/minecraft-integration/widgets/status.tpl'), 'utf8'), widget)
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

test('every connection writing for a server gets what the forum sends it', async () => {
  const M = h.load('lib/middleware')
  const Sockets = h.load('lib/sockets')
  const room = M.serverRoom
  db.sortedSetAdd('mi:servers', 20, '20'); db.setObject('mi:server:20:config', { name: 'Net', address: 'x', APIKey: 'key20' })
  db.sortedSetAdd('mi:servers', 21, '21'); db.setObject('mi:server:21:config', { name: 'Other', address: 'x', APIKey: 'key21' })

  const fakeSocket = () => { const rooms = new Set(); return { rooms, handshake: { address: '127.0.0.1' }, join: r => rooms.add(r), leave: r => rooms.delete(r) } }
  const write = (socket, key) => new Promise((resolve, reject) => M.writeSocket.call({ method: (d, n) => n() }, socket, { key }, err => (err ? reject(err) : resolve())))

  const a = fakeSocket(); const b = fakeSocket()
  await write(a, 'key20'); await write(b, 'key20')
  assert.deepStrictEqual([...a.rooms, ...b.rooms], [room(20, 'key20'), room(20, 'key20')])

  // A connection that writes for another server leaves the first one's room.
  await write(b, 'key21')
  assert.deepStrictEqual([...b.rooms], [room(21, 'key21')])

  h.emitted.length = 0
  Sockets.sendWebChatToServer({ sid: '20', chat: { name: 'web', message: 'hi' } })
  await h.tick()
  assert.deepStrictEqual(h.emitted.map(e => [e.room, e.ev]), [[room(20, 'key20'), 'eventWebChat']])
})

test('a server\'s room can\'t be named by someone without the forum\'s secret', () => {
  const M = h.load('lib/middleware')

  // Any signed-in user can join a room they can name, so the name is not
  // only the server id.
  assert.notStrictEqual(M.serverRoom(20), 'mi_server_20')
  assert.match(M.serverRoom(20), /^mi_server_20_[0-9a-f]{32}$/)
  assert.strictEqual(M.serverRoom(20), M.serverRoom('20'))
  assert.notStrictEqual(M.serverRoom(20), M.serverRoom(21))
  assert(M.isServerRoom(M.serverRoom(20)))
  assert(!M.isServerRoom('mi_server_20'))
})

test('a proxy that stops no longer counts', async () => {
  db.setObject('mi:server:15:config', { name: 'Network', address: 'x' })
  const limited = (instance, players, maxPlayers) => h.call(C.status, {
    sid: '15', instance, timestamp: Date.now(), version: 'Velocity', players: players.map(p => ({ ...p })), plugins: [], mods: [], servers: ['lobby'], maxPlayers,
  })
  await limited('proxy-a', [NOTCH], 100)
  await limited('proxy-b', [JEB], 50)
  assert.deepStrictEqual((await online('15')).names, ['Notch', 'jeb_'])
  assert.strictEqual(parseInt((await status('15')).maxPlayers, 10), 150)

  await h.call(C.stop, { sid: '15', instance: 'proxy-b' })
  const st = await online('15')
  assert.deepStrictEqual(st.names, ['Notch'])
  assert.strictEqual(parseInt((await status('15')).maxPlayers, 10), 100)
  assert.deepStrictEqual(Object.keys(db.store.get('mi:server:15:instances')), ['proxy-a'])

  // The last one leaves nobody listed.
  await h.call(C.stop, { sid: '15', instance: 'proxy-a' })
  assert.deepStrictEqual((await online('15')).names, [])

  await assert.rejects(h.call(C.stop, { sid: '15' }))
})

test('the MOTD, icon and version come from one proxy, and the plugins of all', async () => {
  db.setObject('mi:server:16:config', { name: 'Network', address: 'x' })
  // The header of a 64 pixel PNG and its data, different for each proxy.
  const icon = instance => {
    const png = Buffer.alloc(45 + instance.length)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png)
    png.writeUInt32BE(13, 8)
    png.write('IHDR', 12)
    png.writeUInt32BE(64, 16)
    png.writeUInt32BE(64, 20)
    png.writeUInt32BE(instance.length, 33)
    png.write('IDAT', 37)
    png.write(instance, 41)
    return `data:image/png;base64,${png.toString('base64')}`
  }
  const report = (instance, motd, version, plugins) => h.call(C.status, {
    sid: '16', instance, timestamp: Date.now(), version, motd, icon: icon(instance), players: [], plugins, mods: [], servers: [], maxPlayers: 10,
  })
  const shown = async () => { db.setObjectField('mi:server:16', 'lastPing', Date.now()); const st = await status('16'); return [st.motd, st.version, st.icon] }
  const plugins = async () => (await h.call((d, n) => Servers.getServerPlugins('16', n))).map(p => p.name)

  await report('proxy-b', 'B motd', 'BungeeCord', [{ name: 'LuckPerms', version: '5' }])
  assert.deepStrictEqual((await shown())[0], 'B motd')

  // Whichever reports, the first proxy by id is shown.
  await report('proxy-a', 'A motd', 'Velocity', [{ name: 'NodeBBIntegration', version: '1' }, { name: 'LuckPerms', version: '5' }])
  assert.deepStrictEqual(await shown(), ['A motd', 'Velocity', icon('proxy-a')])
  await report('proxy-b', 'B motd', 'BungeeCord', [{ name: 'LuckPerms', version: '5' }])
  assert.deepStrictEqual(await shown(), ['A motd', 'Velocity', icon('proxy-a')])

  assert.deepStrictEqual(await plugins(), ['LuckPerms', 'NodeBBIntegration'])
})

test('connections that joined with an old API key get nothing once the key changes, or the server is turned off', async () => {
  const M = h.load('lib/middleware')
  const Sockets = h.load('lib/sockets')
  db.sortedSetAdd('mi:servers', 22, '22'); db.setObject('mi:server:22:config', { name: 'Leaky', address: 'x', APIKey: 'old-key-22' })
  h.load('lib/servers').resetKeyIndex()

  const rooms = new Set()
  const socket = { rooms, handshake: { address: '127.0.0.1' }, join: r => rooms.add(r), leave: r => rooms.delete(r) }
  await new Promise((resolve, reject) => M.writeSocket.call({ method: (d, n) => n() }, socket, { key: 'old-key-22' }, err => (err ? reject(err) : resolve())))
  const joined = [...rooms][0]

  const sentTo = async () => {
    h.emitted.length = 0
    Sockets.sendWebChatToServer({ sid: '22', chat: { name: 'web', message: 'hi' } })
    await h.tick()
    return h.emitted.filter(e => e.ev === 'eventWebChat').map(e => e.room)
  }

  assert.deepStrictEqual(await sentTo(), [joined])

  // The admin gives the server a new key: the room of the old one is left alone.
  db.setObject('mi:server:22:config', { APIKey: 'new-key-22' })
  const now = await sentTo()
  assert.strictEqual(now.length, 1)
  assert.notStrictEqual(now[0], joined)
  assert.strictEqual(now[0], M.serverRoom('22', 'new-key-22'))

  // Turned off, or without a key: nothing is sent.
  db.setObject('mi:server:22:config', { disable: 1 })
  assert.deepStrictEqual(await sentTo(), [])
  db.setObject('mi:server:22:config', { disable: 0, APIKey: '' })
  assert.deepStrictEqual(await sentTo(), [])
})
