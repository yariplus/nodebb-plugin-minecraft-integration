// The Server List Ping (#85) and the latency it measures (#82).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()
const fakeMinecraft = require('./helpers/fake-minecraft')

const { db, emitted } = h
const SLP = h.load('lib/serverlistping')
const Servers = h.load('lib/servers')
const Updater = h.load('lib/updater')

const ping = address => new Promise(resolve => SLP.ping(address, (err, response, latency) => resolve({ err, response, latency })))
const status = sid => h.call((d, n) => Servers.getServerStatus(sid, n))
const cycle = async () => { Updater.updateServers(); await h.tick(500) }

let server, silent, closed

test.before(async () => {
  server = await fakeMinecraft({
    status: {
      version: { name: 'Paper 1.21.11', protocol: 774 },
      players: { max: 7, online: 2, sample: [{ name: 'Notch', id: '069a79f4-44e9-4726-a5be-fca90e38aaf5' }, { name: '§aJoin us!', id: '00000000-0000-0000-0000-000000000000' }] },
      description: { text: '', extra: [{ text: 'Green ', color: 'green' }, { text: 'bold', color: 'green', bold: true }] },
    },
  })
  silent = await fakeMinecraft({ pong: false })
  // A port nothing listens on.
  const spare = await fakeMinecraft()
  closed = spare.address
  await spare.close()
})

test.after(async () => {
  await server.close()
  await silent.close()
})

test('reads the status and times the pong', async () => {
  const { err, response, latency } = await ping(server.address)
  assert.ifError(err)
  assert.strictEqual(response.version.name, 'Paper 1.21.11')
  assert(Number.isInteger(latency) && latency >= 0 && latency < 2000)

  const parsed = SLP.toStatus(response)
  assert.strictEqual(parsed.motd, '§aGreen §r§a§lbold')
  assert.strictEqual(parsed.onlinePlayers, 2)
  // The text line with a zero id is not a player.
  assert.deepStrictEqual(parsed.players, [{ name: 'Notch', id: '069a79f444e94726a5befca90e38aaf5' }])
})

test('uses the time the status took when the server never answers the ping', async () => {
  const { err, response, latency } = await ping(silent.address)
  assert.ifError(err)
  assert(response && Number.isInteger(latency))
})

test('fails for a closed port and a bad address', async () => {
  assert((await ping(closed)).err)
  assert((await ping('host:70000')).err)
})

test('parses addresses', () => {
  assert.deepStrictEqual(SLP.parseAddress('mc.example.com'), { host: 'mc.example.com', port: null })
  assert.deepStrictEqual(SLP.parseAddress('mc.example.com:25570'), { host: 'mc.example.com', port: 25570 })
  assert.deepStrictEqual(SLP.parseAddress('[::1]:25565'), { host: '::1', port: 25565 })
  assert.strictEqual(SLP.parseAddress('host:70000'), null)
})

test('the updater pings servers that are not connected, unless turned off', async () => {
  db.sortedSetAdd('mi:servers', 0, '0'); db.sortedSetAdd('mi:servers', 1, '1'); db.sortedSetAdd('mi:servers', 2, '2')
  db.setObject('mi:server:0:config', { name: 'Up', address: server.address })
  db.setObject('mi:server:1:config', { name: 'Down', address: closed })
  db.setObject('mi:server:2:config', { name: 'Off', address: server.address, listPing: '0' })
  await h.tick()
  await cycle()

  const up = await status('0')
  assert(up.isServerOnline)
  assert.strictEqual(up.source, 'ping')
  assert.strictEqual(up.maxPlayers, 7)
  assert.strictEqual(up.onlinePlayers, 2)
  assert.deepStrictEqual(up.players.map(p => p.name), ['Notch'])
  assert(!(await status('1')).isServerOnline)
  assert(!(await status('2')).isServerOnline)

  // The graphs count the players the ping reported, not the sample.
  const stamp = [...db.store.keys()].find(k => k.startsWith('mi:server:0:ping:'))
  assert.strictEqual(String(db.store.get(stamp).count), '2')
  assert(emitted.some(e => e.ev === 'mi.status' && e.d.sid === '0' && e.d.isServerOnline))

  // Latency was stored for the pinged server only.
  assert.strictEqual(zsetSize('mi:server:0:latencies'), 1)
  assert.strictEqual(zsetSize('mi:server:2:latencies'), 0)

  // Once the plugin sends a status, it is the plugin's.
  db.setObject('mi:server:0', { timestamp: Date.now(), lastPing: Date.now() })
  assert.strictEqual((await status('0')).source, 'plugin')
})

test('a status that comes while the server is pinged is not replaced', async () => {
  await db.setObject('mi:server:0', { timestamp: 0, lastPing: 0, version: 'old' })
  let release
  const task = Servers.inServerOrder
  // The server's own status is being stored.
  task('0', next => { release = next }, () => {})
  await cycle()
  await db.setObject('mi:server:0', { timestamp: Date.now(), lastPing: Date.now(), source: 'plugin', version: 'plugin version' })
  release()
  await h.tick(50)

  assert.strictEqual(db.store.get('mi:server:0').version, 'plugin version')
})

test('a connected server is pinged for latency only', async () => {
  db.setObject('mi:server:0', { timestamp: Date.now(), lastPing: Date.now(), source: 'plugin', tps: '19.5', version: 'plugin version' })
  await h.tick()
  await cycle()

  assert(zsetSize('mi:server:0:latencies') >= 1)
  assert.strictEqual(db.store.get('mi:server:0').version, 'plugin version')
})

function zsetSize (key) {
  return db.store.has(key) ? db.store.get(key).size : 0
}

// #197: replies that are not a server's. Each server sends its bytes once
// the client has sent the handshake and status request.
const net = require('net')

function rawServer (reply) {
  const sockets = new Set()
  const srv = net.createServer(socket => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.once('data', () => reply(socket))
  })
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({
    address: `127.0.0.1:${srv.address().port}`,
    close: () => new Promise(resolve => { sockets.forEach(s => s.destroy()); srv.close(resolve) }),
  })))
}

const statusPacket = json => {
  const text = Buffer.from(json, 'utf8')
  const body = Buffer.concat([SLP.writeVarInt(0x00), SLP.writeVarInt(text.length), text])
  return Buffer.concat([SLP.writeVarInt(body.length), body])
}

const STATUS = JSON.stringify({ version: { name: 'Raw' }, players: { max: 1, online: 0 }, description: 'raw' })

const pingRaw = async (reply, within = 3000) => {
  const srv = await rawServer(reply)
  const started = Date.now()
  try {
    const result = await ping(srv.address)
    assert(Date.now() - started < within, `took ${Date.now() - started} ms`)
    return result
  } finally {
    await srv.close()
  }
}

test('a packet size that decodes as negative ends the ping instead of hanging', async () => {
  const { err, response } = await pingRaw(socket => socket.write(Buffer.concat([statusPacket(STATUS), Buffer.from([0xfb, 0xff, 0xff, 0xff, 0x0f, 0x05])])))
  assert.ifError(err)
  assert.strictEqual(response.version.name, 'Raw')
})

test('a VarInt too long, a size of zero or one too large fails at once', async () => {
  assert.throws(() => SLP.readVarInt(Buffer.from([0xff, 0xff, 0xff, 0xff, 0x7f]), 0))
  assert((await pingRaw(socket => socket.write(Buffer.from([0x00, 0x00])))).err)
  assert((await pingRaw(socket => socket.write(SLP.writeVarInt(64 * 1024 * 1024)))).err)
})

test('a reply that never ends is cut off', async () => {
  // A size within the limit, then more bytes than it, without end.
  const { err } = await pingRaw(socket => {
    socket.write(SLP.writeVarInt(1000000))
    const junk = Buffer.alloc(64 * 1024, 0x41)
    const send = () => { if (!socket.destroyed && socket.write(junk)) setImmediate(send) }
    socket.on('drain', send)
    send()
  })
  assert(err)
})

test('a status that is not an object is an error', async () => {
  assert((await pingRaw(socket => socket.write(statusPacket('null')))).err)
  assert((await pingRaw(socket => socket.write(statusPacket('[1]')))).err)
})

test('a deeply nested description is read to a limit, without throwing', async () => {
  const depth = 20000
  const description = '{"text":"a","extra":['.repeat(depth) + '"x"' + ']}'.repeat(depth)
  const { err, response } = await pingRaw(socket => socket.write(statusPacket(`{"version":{"name":"Deep"},"description":${description}}`)))
  assert.ifError(err)

  const parsed = SLP.toStatus(response)
  assert.strictEqual(parsed.version, 'Deep')
  assert(parsed.motd.startsWith('a') && parsed.motd.length < 1000)

  // A colour of its own is written as servers do in text.
  assert.strictEqual(SLP.toStatus({ description: { extra: [{ text: 'Hi', color: '#FF8800', bold: true }] } }).motd, '§x§F§F§8§8§0§0§lHi')
  // An emoji is not cut in half.
  assert.strictEqual(SLP.toStatus({ description: 'x'.repeat(4095) + '😀' }).motd, 'x'.repeat(4095))

  // Odd responses give an empty status, not an error.
  assert.strictEqual(SLP.toStatus(null).motd, '')
  assert.strictEqual(SLP.toStatus({ players: 'x', description: { color: '__proto__', text: 'hi' } }).motd, 'hi')
})
