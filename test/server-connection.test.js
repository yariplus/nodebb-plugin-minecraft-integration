// When a server counts as connected, and what a page sees while it reports.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()
const fakeMinecraft = require('./helpers/fake-minecraft')

const { db } = h
const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')
const SLP = h.load('lib/serverlistping')
const Updater = h.load('lib/updater')

const NOTCH = { name: 'Notch', id: '069a79f444e94726a5befca90e38aaf5' }
const JEB = { name: 'jeb_', id: '853c80ef3c3749fdaa49938b674adae6' }

const status = sid => h.call((d, n) => Servers.getServerStatus(sid, n))
const cycle = async () => { Updater.updateServers(); await h.tick(300) }
const send = (sid, players, more) => h.call(C.status, { sid, timestamp: Date.now(), players: players.map(player => ({ ...player })), plugins: [], mods: [], ...more })
const names = async sid => (await status(sid)).players.map(player => player.name).sort()

// What the database had for a key after each write to it.
async function during (key, fn) {
  const seen = []
  const wrapped = ['delete', 'setObject', 'sortedSetAdd', 'sortedSetRemove', 'deleteObjectFields']
  const before = {}
  for (const name of wrapped) {
    before[name] = db[name]
    db[name] = (k, ...args) => {
      const result = before[name](k, ...args)
      if (k === key) { const now = db.store.get(k); seen.push(now instanceof Map ? [...now.keys()] : { ...now }) }
      return result
    }
  }
  try { await fn() } finally { for (const name of wrapped) db[name] = before[name] }
  return seen
}

test.before(async () => {
  for (const sid of ['0', '1', '2']) {
    db.sortedSetAdd('mi:servers', Number(sid), sid)
    db.setObject(`mi:server:${sid}:config`, { name: `Server ${sid}`, address: '127.0.0.1:1', listPing: '0', APIKey: `key${sid}` })
  }
  await h.tick()
})

test('a server too busy to send its status each minute stays as it is while it pings', async () => {
  await send('0', [NOTCH], { tps: 9, version: 'Paper' })
  db.setObject('mi:server:0', { timestamp: Date.now() - 3 * 60000, lastPing: Date.now() - 1000 })
  await cycle()

  assert.strictEqual((await status('0')).version, 'Paper')
  assert.deepStrictEqual(await names('0'), ['Notch'])

  // Nothing at all for two minutes: it is gone.
  db.setObject('mi:server:0', { timestamp: Date.now() - 3 * 60000, lastPing: Date.now() - 2 * 60000 })
  await cycle()
  assert(!(await status('0')).isServerOnline)
  assert(!db.store.get('mi:server:0').version)
})

test('the answer to a ping never replaces the status of a server that connected meanwhile', async t => {
  let answer
  t.mock.method(SLP, 'ping', (address, next) => { answer = next })
  db.setObjectField('mi:server:0:config', 'listPing', '1')
  await cycle()
  assert(answer)

  await send('0', [NOTCH], { version: 'Paper' })
  db.setObjectField('mi:server:0', 'lastPing', Date.now())
  answer(null, { version: { name: 'Pinged' }, players: { max: 5, online: 0 }, description: 'pinged' }, 12)
  await h.tick(300)

  assert.strictEqual((await status('0')).version, 'Paper')
  assert.deepStrictEqual(await names('0'), ['Notch'])

  // Nor does a ping that failed.
  answer(new Error('Timed out.'))
  await h.tick(300)
  assert.strictEqual((await status('0')).version, 'Paper')
})

test('the status, the players and the config are never missing while they are replaced', async () => {
  await send('1', [NOTCH, JEB], { version: 'Paper', motd: 'one' })

  const statuses = await during('mi:server:1', () => send('1', [NOTCH], { version: 'Paper', motd: 'two' }))
  assert(statuses.length && statuses.every(stored => stored.version === 'Paper'))

  const players = await during('mi:server:1:players', () => send('1', [JEB], { version: 'Paper' }))
  assert(players.length && players.every(members => members.length))
  assert.deepStrictEqual(await names('1'), ['jeb_'])

  const { setServerConfig } = h.load('lib/controllers/controllers-admin')
  await db.setObjectField('mi:server:1:config', 'oldField', 'x')
  const configs = await during('mi:server:1:config', () => h.call(setServerConfig, { sid: '1', config: { name: 'New', address: 'mc.example.com', APIKey: 'key1' } }))
  assert(configs.length && configs.every(stored => stored.APIKey === 'key1'))
  assert.strictEqual(db.store.get('mi:server:1:config').oldField, undefined)
})

test('a status without a field removes the one stored before', async () => {
  await send('1', [], { version: 'Paper', motd: 'one' })
  await h.call((d, n) => Servers.setServerStatus('1', { sid: '1' }, Date.now(), n))
  assert(!('motd' in db.store.get('mi:server:1')))
})

test('the stop of an instance the server does not have leaves its players', async () => {
  await send('2', [NOTCH], { instance: 'proxy-a' })
  db.setObjectField('mi:server:2', 'lastPing', Date.now())
  await h.call(C.stop, { sid: '2', instance: 'never-seen' })
  assert.deepStrictEqual(await names('2'), ['Notch'])
  assert((await status('2')).isServerOnline)
})

test('a server is offline at once when its last instance stops', async () => {
  await send('2', [NOTCH], { instance: 'proxy-a' })
  await send('2', [JEB], { instance: 'proxy-b' })
  db.setObjectField('mi:server:2', 'lastPing', Date.now())

  await h.call(C.stop, { sid: '2', instance: 'proxy-a' })
  assert((await status('2')).isServerOnline)
  assert.deepStrictEqual(await names('2'), ['jeb_'])

  await h.call(C.stop, { sid: '2', instance: 'proxy-b' })
  assert(!(await status('2')).isServerOnline)
  assert.deepStrictEqual(await names('2'), [])
})

test('play time counts a minute once', async () => {
  const minute = Math.floor(Date.now() / 60000) * 60000
  const played = async () => (await db.sortedSetScore('mi:server:1:players:playtime', NOTCH.id)) || 0
  await db.delete('mi:server:1:players:playtime')

  for (const [timestamp, last, expected] of [[minute, minute - 60000, 60000], [minute, minute, 60000], [minute + 60000, minute, 120000]]) {
    await db.setObjectField('mi:server:1', 'timestamp', last)
    await h.call((d, n) => Servers.setServerPlayers('1', [NOTCH], timestamp, n))
    await h.tick()
    assert.strictEqual(await played(), expected)
  }
})

test('a pinged server shows how many are online, not how many the ping named', async () => {
  const server = await fakeMinecraft({ status: { version: { name: 'x', protocol: 1 }, players: { max: 50, online: 31, sample: [{ name: 'Notch', id: NOTCH.id }] }, description: 'x' } })
  db.setObject('mi:server:0:config', { address: server.address, listPing: '1' })
  await db.delete('mi:server:0')
  await cycle()
  await server.close()

  const stored = await status('0')
  assert.strictEqual(stored.source, 'ping')
  assert.strictEqual(Number(stored.onlinePlayers), 31)
})
