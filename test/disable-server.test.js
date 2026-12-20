// Disable Server in the server editor (#227).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, logs } = h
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
