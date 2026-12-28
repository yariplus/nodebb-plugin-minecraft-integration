// A server's status, and the updater's warnings when a server stops sending (#120).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, logs } = h
const Servers = h.load('lib/servers')
const Updater = h.load('lib/updater')

const cycle = async () => { Updater.updateServers(); await h.tick(); await h.tick() }
const messages = () => logs.map(([level, text]) => `${level}: ${text}`)

test('a server that never sent a status is offline, with no players', async () => {
  db.sortedSetAdd('mi:servers', 0, '0')
  // Server List Ping off, so the updater does not try to reach x:1.
  db.setObject('mi:server:0:config', { name: 'Fresh', address: 'x:1', APIKey: 'k', listPing: '0' })
  await h.tick()

  const status = await h.call((d, n) => Servers.getServerStatus('0', n))
  assert.strictEqual(status.isServerOnline, false)
  assert.deepStrictEqual(status.players, [])

  const all = await h.call((d, n) => Servers.getAllServersStatus(n))
  assert.strictEqual(all.length, 1)
  assert.strictEqual(all[0].sid, '0')
})

test('warns once that a server is not connected, and logs when it connects', async () => {
  await cycle(); await cycle(); await cycle()

  assert(!messages().some(m => m.startsWith('error')), messages().join('\n'))
  assert(!messages().some(m => m.includes('MISSING')), messages().join('\n'))
  assert.strictEqual(messages().filter(m => m.includes('is not connected')).length, 1)

  logs.length = 0
  db.setObject('mi:server:0', { timestamp: Math.floor(Date.now() / 60000) * 60000, tps: 20 })
  await cycle()
  assert(messages().some(m => m.includes('is connected')))

  // And warns again, once, when it stops again.
  logs.length = 0
  db.setObject('mi:server:0', { timestamp: Date.now() - 10 * 60000 })
  await cycle(); await cycle()
  assert.strictEqual(messages().filter(m => m.includes('is not connected')).length, 1)
})

test('times are numbers, also from Redis, which stores them as text', async () => {
  db.setObject('mi:server:0', { timestamp: '1798357560000', lastPing: '1798357595257' })
  await h.tick()

  const status = await h.call((d, n) => Servers.getServerStatus('0', n))
  assert.strictEqual(status.timestamp, 1798357560000)
  assert.strictEqual(status.lastPing, 1798357595257)
})
