// What a server, or anyone with its API key, can send: pictures too large
// to decode, statuses with more than the forum uses, floods of statuses,
// names that are not names, and Server List Ping replies that do not end.
const test = require('node:test')
const assert = require('node:assert')
const net = require('net')
const { Jimp } = require('jimp')
const h = require('./helpers/harness')()

const { db } = h
const Pictures = h.load('lib/pictures')
const Avatars = h.load('lib/avatars')
const Sockets = h.load('lib/sockets')
const Utils = h.load('lib/utils')
const SLP = h.load('lib/serverlistping')
const Chat = h.load('lib/controllers/controllers-chat')
const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')

const status = sid => h.call((d, n) => Servers.getServerStatus(sid, n))

// A PNG header of the given size, with chunks after it.
function png (width, height, ...chunks) {
  const header = Buffer.alloc(33)
  Pictures.PNG_SIGNATURE.copy(header)
  header.writeUInt32BE(13, 8)
  header.write('IHDR', 12)
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)

  return Buffer.concat([header, ...chunks.map(([type, data = Buffer.alloc(0)]) => {
    const chunk = Buffer.alloc(12 + data.length)
    chunk.writeUInt32BE(data.length, 0)
    chunk.write(type, 4)
    data.copy(chunk, 8)
    return chunk
  })])
}

const base64 = buffer => `data:image/png;base64,${buffer.toString('base64')}`

test('only PNGs of a size a skin can be are decoded', () => {
  const ok = []
  const check = (buffer, side) => Pictures.checkPicture(buffer, err => ok.push(err ? err.message : 'ok'), side)

  check(png(64, 64))
  check(png(1024, 512))
  check(png(12000, 12000))
  check(png(0, 64))
  check(Buffer.from('BM not a png at all, but long enough'))
  check(png(128, 128), 64)

  assert.deepStrictEqual(ok, ['ok', 'ok', 'The picture is too large.', 'The picture is too large.', 'Not a PNG.', 'The picture is too large.'])
})

test('a server icon is a still PNG of at most 64 pixels and 64 KB', () => {
  const still = png(64, 64, ['IDAT', Buffer.from('x')])

  assert.strictEqual(Pictures.serverIcon(base64(still)), base64(still))
  // Old servers put line breaks in the base64.
  assert.strictEqual(Pictures.serverIcon(`data:image/png;base64,${still.toString('base64').replace(/(.{10})/g, '$1\n')}`), base64(still))

  assert.strictEqual(Pictures.serverIcon(base64(png(65, 64, ['IDAT']))), '')
  assert.strictEqual(Pictures.serverIcon(base64(png(12000, 12000, ['IDAT']))), '')
  // Animated: its frames are each decoded.
  assert.strictEqual(Pictures.serverIcon(base64(png(64, 64, ['acTL', Buffer.alloc(8)], ['IDAT']))), '')
  // No picture data at all.
  assert.strictEqual(Pictures.serverIcon(base64(png(64, 64))), '')
  assert.strictEqual(Pictures.serverIcon(base64(png(64, 64, ['IDAT', Buffer.alloc(Pictures.MAX_ICON_BYTES)]))), '')
  assert.strictEqual(Pictures.serverIcon('data:image/png;base64,<b>'), '')
  assert.strictEqual(Pictures.serverIcon({}), '')
})

test('a pocket skin is stored only if it is a PNG of a skin\'s size', async () => {
  const skin = await new Jimp({ width: 64, height: 64, color: 0x0000ffff }).getBuffer('image/png')
  const stored = name => h.call((d, n) => db.getObjectField(`mi:pocketavatar:${name}`, 'full', n))

  await h.call((d, n) => Avatars.storePocketAvatar('Steve', skin.toString('base64'), n))
  assert.strictEqual(await stored('Steve'), skin.toString('base64'))

  await h.call((d, n) => Avatars.storePocketAvatar('Huge', base64(png(12000, 12000, ['IDAT'])), n))
  await h.call((d, n) => Avatars.storePocketAvatar('Big', 'A'.repeat(Avatars.MAX_POCKET_SKIN_BYTES * 2), n))
  await h.call((d, n) => Avatars.storePocketAvatar('../x', skin.toString('base64'), n))
  assert(!await stored('Huge'))
  assert(!await stored('Big'))
  assert(!await stored('../x'))

  const face = await h.call((d, n) => Avatars.getPocketAvatarBase('Steve', n))
  assert(face.base)
})

test('a pocket skin that cannot be read is tried once, not for every request', async () => {
  // A header of a skin's size, and nothing a picture can be read from.
  await h.call((d, n) => Avatars.storePocketAvatar('Broken', base64(png(64, 64, ['IDAT', Buffer.from('nope')])), n))

  await assert.rejects(h.call((d, n) => Avatars.getPocketAvatarBase('Broken', n)))
  assert.strictEqual(await h.call((d, n) => db.getObjectField('mi:pocketavatar:Broken', 'avatar', n)), 'not-a-skin')
  await assert.rejects(h.call((d, n) => Avatars.getPocketAvatarBase('Broken', n)), /not a skin/)
})

test('only the newest pocket skins are kept', async () => {
  for (const name of ['A1', 'A2', 'A3']) {
    db.sortedSetAdd('mi:pocketavatars', Date.now(), name)
    db.setObjectField(`mi:pocketavatar:${name}`, 'full', 'x')
    await h.tick(2)
  }

  await h.call((d, n) => Avatars.pruneOldPocketAvatars(2, n))
  const kept = await h.call((d, n) => db.getSortedSetRevRange('mi:pocketavatars', 0, -1, n))
  assert.deepStrictEqual(kept, ['A3', 'A2'])
  assert(!await h.call((d, n) => db.getObjectField('mi:pocketavatar:A1', 'full', n)))
})

test('a status keeps only the fields the forum uses, at the game\'s lengths', async () => {
  db.sortedSetAdd('mi:servers', 30, '30')
  db.setObject('mi:server:30:config', { name: 'S30', address: 'x', APIKey: 'k30' })
  await h.tick()

  const players = [
    { name: 'Notch', id: '069a79f4-44e9-4726-a5be-fca90e38aaf5', prefix: 'p'.repeat(5000), groups: Array(500).fill('g'), extra: 'x'.repeat(1000) },
    { name: '[[not:a-name]]', id: '853c80ef3c3749fdaa49938b674adae6' },
    { name: 'jeb_', id: '<b>' },
  ]
  await h.call(C.status, {
    sid: '30', timestamp: Date.now(), players, plugins: Array(1000).fill({ name: 'P', version: 'v'.repeat(500) }), mods: [],
    motd: 'm'.repeat(100000), version: 'v'.repeat(1000), tps: '20'.repeat(100), icon: base64(png(12000, 12000, ['IDAT'])), maxPlayers: '-5',
  })

  const st = await status('30')
  assert.deepStrictEqual(st.players.map(p => p.name), ['Notch'])
  assert.strictEqual(st.pluginList.length, 500)
  assert.strictEqual(st.pluginList[0].version.length, 64)
  assert.strictEqual(st.motd.length, 4096)
  assert.strictEqual(st.version.length, 256)
  assert(!st.icon)
  assert.strictEqual(st.maxPlayers, 0)

  // As stored, for the pages and the graphs.
  const [stored] = JSON.parse(await h.call((d, n) => db.getObjectField('mi:server:30', 'players', n)))
  assert.strictEqual(stored.prefix.length, 256)
  assert.strictEqual(stored.groups.length, 50)
  assert.strictEqual(stored.extra, undefined)
})

test('one API key can report at most MAX_INSTANCES proxies at once', async () => {
  db.sortedSetAdd('mi:servers', 31, '31')
  db.setObject('mi:server:31:config', { name: 'S31', address: 'x', APIKey: 'k31' })
  await h.tick()

  const report = instance => h.call((d, n) => Servers.mergeInstanceStatus('31', instance, { players: [], servers: [], maxPlayers: 1, info: {}, plugins: [], mods: [] }, n))

  for (let i = 0; i < Servers.MAX_INSTANCES; i++) await report(`proxy-${i}`)
  await assert.rejects(report('one-too-many'), /Too many proxies/)
  // One already heard from is still taken.
  await report('proxy-0')
})

test('statuses reach the pages at most once an interval, newest last, without the icon', async () => {
  Sockets.throttle.interval = 100
  h.emitted.length = 0

  await db.setObject('mi:server:40:config', { name: 'Forty' })

  for (let i = 0; i < 20; i++) {
    db.setObject('mi:server:40', { map: `map${i}`, icon: 'data:image/png;base64,AAAA' })
    Sockets.sendStatusToUsers({ sid: 40, map: `map${i}`, icon: 'data:image/png;base64,AAAA' })
  }
  // Another server is not held back by the first.
  Sockets.sendStatusToUsers({ sid: 41, map: 'other' })
  // What changed since is sent, not what was waiting.
  db.setObjectField('mi:server:40', 'map', 'newest')
  await h.tick(200)

  const sent = h.emitted.filter(e => e.ev === 'mi.status').map(e => e.d)
  assert.deepStrictEqual(sent.map(d => `${d.sid}:${d.map}`), ['40:map0', '41:other', '40:newest'])
  assert(sent.every(d => d.icon === undefined))
})

test('player chat needs a name and id a player can have', async () => {
  const sent = data => h.call((d, n) => Chat.playerChat(data, n))

  await sent({ sid: 0, type: 'player', name: 'Notch', id: '069a79f444e94726a5befca90e38aaf5', message: 'hi' })
  await sent({ sid: 0, type: 'player', name: '[[a:b]]', id: '069a79f444e94726a5befca90e38aaf5', message: 'hi' })
  await sent({ sid: 0, type: 'player', name: 'Notch', id: '"><b>', message: 'hi' })

  const stored = await h.call((d, n) => h.load('lib/chat').getChats(0, 10, n))
  assert.deepStrictEqual(stored.chats.map(m => m.name), ['Notch'])
})

test('reported names and ids are checked, and brackets are escaped', () => {
  for (const name of ['Notch', 'jeb_', '.Steve', '*Bedrock Name', 'Ünïcode']) assert(Utils.isReportedName(name), name)
  for (const name of ['', 'a:b', '[x]', '<b>', 'a/b', 'x'.repeat(65), 'a\nb', 5]) assert(!Utils.isReportedName(name), String(name))

  assert(Utils.isReportedId('069a79f4-44e9-4726-a5be-fca90e38aaf5'))
  assert(!Utils.isReportedId('a b'))

  assert.strictEqual(Utils.escapeHTML('[[x]]'), '&lsqb;&lsqb;x&rsqb;&rsqb;')
})

// A server that answers the status, then sends without end.
function floodServer () {
  const sockets = new Set()
  const srv = net.createServer(socket => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.once('data', () => {
      const json = Buffer.from(JSON.stringify({
        version: { name: 'v'.repeat(5000) },
        players: { online: 1, max: 1, sample: Array.from({ length: 500 }, (_, i) => ({ name: `P${i}`, id: `069a79f444e94726a5befca90e38a${String(i).padStart(3, '0')}` })) },
        description: 'm'.repeat(50000),
      }))
      const body = Buffer.concat([SLP.writeVarInt(0x00), SLP.writeVarInt(json.length), json])
      socket.write(Buffer.concat([SLP.writeVarInt(body.length), body]))

      // Then packets of a byte, as fast as they go.
      const junk = Buffer.alloc(64 * 1024, 0x01)
      const send = () => { if (!socket.destroyed && socket.write(junk)) setImmediate(send) }
      socket.on('drain', send)
      send()
    })
  })
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({
    address: `127.0.0.1:${srv.address().port}`,
    close: () => new Promise(resolve => { sockets.forEach(s => s.destroy()); srv.close(resolve) }),
  })))
}

test('a server that keeps sending after its status is not read further', async () => {
  const srv = await floodServer()
  const started = Date.now()

  try {
    const { err, response } = await new Promise(resolve => SLP.ping(srv.address, (err, response) => resolve({ err, response })))
    assert.ifError(err)
    assert(Date.now() - started < 1000, `took ${Date.now() - started} ms`)

    const parsed = SLP.toStatus(response)
    assert.strictEqual(parsed.version.length, 256)
    assert.strictEqual(parsed.motd.length, 4096)
    assert.strictEqual(parsed.players.length, 50)
  } finally {
    await srv.close()
  }
})
