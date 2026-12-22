// Disable Server in the server editor (#227).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, logs, emitted, stubs } = h
const Servers = h.load('lib/servers')
const ServerListPing = h.load('lib/serverlistping')
const Updater = h.load('lib/updater')
const Widgets = h.load('lib/widgets')

const pinged = []
ServerListPing.ping = (address, next) => { pinged.push(address); next(new Error('offline')) }

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0')
  db.sortedSetAdd('mi:servers', 1, '1')
  db.setObject('mi:server:0:config', { name: 'On', address: 'on:1', APIKey: 'key-on' })
  db.setObject('mi:server:1:config', { name: 'Off', address: 'off:1', APIKey: 'key-off', disable: '1' })
  await h.tick()
})

test('a disabled server\'s key is refused', async () => {
  assert.strictEqual(await h.call((d, n) => Servers.getSidUsingAPIKey('key-on', n)), '0')
  await assert.rejects(h.call((d, n) => Servers.getSidUsingAPIKey('key-off', n)))
})

test('the updater neither pings nor warns about a disabled server', async () => {
  Updater.updateServers()
  await h.tick(); await h.tick()

  assert.deepStrictEqual(pinged, ['on:1'])
  assert(!logs.some(([, text]) => text.includes('Off')), logs.join('\n'))
})

test('a disabled server\'s status says so, and its widgets show nothing', async () => {
  const status = await h.call((d, n) => Servers.getServerStatus('1', n))
  assert.strictEqual(status.disabled, true)

  const widget = await h.call(Widgets.renderStatus, { data: { sid: '1' } })
  assert.strictEqual(widget, undefined)
})

test('the chat page of a disabled server takes no messages', async () => {
  const { chatPage } = h.load('lib/controllers/controllers-chat')
  stubs['./src/privileges'].global.can = async () => true
  db.sortedSetAdd('uid:5:yuuids', 1, 'a'.repeat(32))

  const page = sid => new Promise((resolve, reject) => chatPage({ params: { sid }, uid: 5 }, { render: (template, data) => resolve(data) }, reject))
  assert.strictEqual((await page('0')).user.canChat, true)
  assert.strictEqual((await page('1')).user.canChat, false)
})

test('the open pages follow a server that is turned off, on or deleted', async () => {
  h.load('lib/sockets').throttle.interval = 0
  h.load('lib/admin').init()
  const sockets = stubs['./src/socket.io/admin'].MinecraftIntegration
  const call = (name, data) => h.call((d, n) => sockets[name]({ uid: 1 }, d, n), data)
  const sent = async () => {
    await h.tick(50)
    const statuses = emitted.filter(e => e.ev === 'mi.status').map(e => e.d)
    emitted.length = 0
    return statuses
  }
  db.setObject('mi:server:0', { name: 'Paper', motd: 'Hi', version: 'Paper 1.21', lastPing: Date.now(), timestamp: Date.now(), maxPlayers: 20 })

  emitted.length = 0
  await call('setServerConfig', { sid: '0', config: { name: 'On', address: 'on:1', APIKey: 'key-on', disable: '1' } })
  let [status, ...more] = await sent()
  assert.strictEqual(more.length, 0)
  assert.deepStrictEqual([String(status.sid), status.disabled, status.isServerOnline, status.motd], ['0', true, false, undefined])

  await call('setServerConfig', { sid: '0', config: { name: 'On', address: 'on:1', APIKey: 'key-on', disable: '0' } })
  ;[status] = await sent()
  assert.deepStrictEqual([String(status.sid), status.disabled, status.motdPlainHTML], ['0', false, 'Hi'])

  await call('deleteServer', { sid: '0' })
  ;[status] = await sent()
  assert.deepStrictEqual([String(status.sid), status.disabled], ['0', true])
})
