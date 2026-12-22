// A server's requests that come together: each sees what the one before stored.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const { inOrder, inOrderAsync } = h.load('lib/in-order')
const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')

const NOTCH = { name: 'Notch', id: '069a79f444e94726a5befca90e38aaf5' }
const JEB = { name: 'jeb_', id: '853c80ef3c3749fdaa49938b674adae6' }

const status = sid => h.call((d, n) => Servers.getServerStatus(sid, n))
const names = async sid => (await status(sid)).players.map(player => player.name).sort()
const send = (sid, players, more) => h.call(C.status, { sid, players: players.map(player => ({ ...player })), plugins: [], mods: [], ...more })

// Mojang's answers, slower for some names.
const delays = {}
global.fetch = async url => {
  const name = decodeURIComponent(String(url).split('/').pop())
  await h.tick(delays[name] || 1)
  const player = [NOTCH, JEB].find(player => player.name === name)
  return new global.Response(JSON.stringify(player || {}), { status: player ? 200 : 404, headers: { 'content-type': 'application/json' } })
}

test.before(async () => {
  for (const sid of ['0', '1', '2', '3']) {
    db.sortedSetAdd('mi:servers', Number(sid), sid)
    db.setObject(`mi:server:${sid}:config`, { name: `Server ${sid}`, address: '127.0.0.1:1', listPing: '0', APIKey: `key${sid}` })
  }
  await h.tick()
})

test('tasks of one key run in order, those of others do not wait', async () => {
  const log = []
  const task = (key, name, ms) => new Promise((resolve, reject) => inOrder(key, next => {
    log.push(`${name} starts`)
    setTimeout(() => { log.push(`${name} ends`); next(null, name) }, ms)
  }, (err, value) => (err ? reject(err) : resolve(value))))

  assert.deepStrictEqual(await Promise.all([task('a', 'a1', 30), task('a', 'a2', 1), task('b', 'b1', 1)]), ['a1', 'a2', 'b1'])
  assert.deepStrictEqual(log, ['a1 starts', 'b1 starts', 'b1 ends', 'a1 ends', 'a2 starts', 'a2 ends'])
})

test('a task that fails or throws does not hold up the next', async () => {
  const failed = inOrderAsync('c', async () => { throw new Error('one') })
  const threw = new Promise((resolve, reject) => inOrder('c', () => { throw new Error('two') }, err => (err ? reject(err) : resolve())))
  const fine = inOrderAsync('c', async () => 'three')

  await assert.rejects(failed, /one/)
  await assert.rejects(threw, /two/)
  assert.strictEqual(await fine, 'three')
})

test('the statuses of two proxies at once show the players of both', async () => {
  await Promise.all([
    send('0', [NOTCH], { instance: 'proxy-a', maxPlayers: 10 }),
    send('0', [JEB], { instance: 'proxy-b', maxPlayers: 20 }),
  ])

  assert.deepStrictEqual(await names('0'), ['Notch', 'jeb_'])
  assert.strictEqual((await status('0')).maxPlayers, 30)
})

test('a status sent twice counts a minute once', async t => {
  // In the middle of a minute.
  t.mock.timers.enable({ apis: ['Date'], now: Math.floor(Date.now() / 60000) * 60000 + 30000 })
  await Promise.all([send('1', [NOTCH]), send('1', [NOTCH]), send('1', [NOTCH])])
  await h.tick()

  assert.strictEqual(db.store.get('mi:server:1:players:playtime').get(NOTCH.id), 60000)
})

test('a proxy that stops while another reports takes only its own players', async () => {
  await send('2', [NOTCH], { instance: 'proxy-a', maxPlayers: 10 })
  await send('2', [JEB], { instance: 'proxy-b', maxPlayers: 20 })
  await Promise.all([
    h.call(C.stop, { sid: '2', instance: 'proxy-a' }),
    send('2', [JEB], { instance: 'proxy-b', maxPlayers: 20 }),
  ])

  assert.deepStrictEqual(await names('2'), ['jeb_'])
  assert.deepStrictEqual(Object.keys(db.store.get('mi:server:2:instances')), ['proxy-b'])
})

test('a player who quits while the join is still checked with Mojang is not left online', async () => {
  await send('3', [])
  delays.Notch = 100
  const join = h.call(C.join, { sid: '3', ...NOTCH, displayName: 'Notch' })
  await h.tick(5)
  // Another connection of the forum already knows the name.
  db.setObjectField('mi:name:Notch', 'uuid', NOTCH.id)
  await Promise.all([join, h.call(C.quit, { sid: '3', ...NOTCH })])

  assert.deepStrictEqual(await names('3'), [])
})

test('the join a proxy sent first does not count as the last, however long its check takes', async () => {
  // The first question about the name takes longest.
  await db.delete('mi:name:jeb_')
  delays.jeb_ = 60
  const proxy = h.call(C.join, { sid: '2', ...JEB, displayName: 'jeb_', prefix: 'proxy' })
  await h.tick(10)
  delays.jeb_ = 1
  await Promise.all([proxy, h.call(C.join, { sid: '3', ...JEB, displayName: 'jeb_', prefix: 'backend' })])

  const { joinedSid, prefix } = await db.getObject(`yuuid:${JEB.id}`)
  assert.deepStrictEqual([joinedSid, prefix], ['3', 'backend'])
})

test('the first requests after a restart all find the server of their key', async () => {
  Servers.resetKeyIndex()
  const lookUp = key => new Promise(resolve => Servers.getSidUsingAPIKey(key, (err, sid) => resolve(err ? err.message : sid)))

  assert.deepStrictEqual(await Promise.all(['key1', 'key1', 'key2', 'nope'].map(lookUp)), ['1', '1', '2', 'Invalid API Key'])
})

test('server 0 can be deleted, with what it still sent meanwhile', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await new Promise((resolve, reject) => Servers.deleteServer({ sid: '0' }, err => (err ? reject(err) : resolve())))
  assert(!(await db.getSortedSetRange('mi:servers', 0, -1)).includes('0'))

  await db.setObject('mi:server:0', { tps: '20' })
  t.mock.timers.tick(10000)
  t.mock.timers.reset()
  await h.tick(50)
  assert(!db.store.has('mi:server:0'))
})

test('a server without a config, left in the list by an older version, is taken off it', async () => {
  await db.sortedSetAdd('mi:servers', 0, '0')
  await h.call((d, next) => Servers.removeStaleData(next))
  assert.deepStrictEqual(await db.getSortedSetRange('mi:servers', 0, -1), ['1', '2', '3'])
})
