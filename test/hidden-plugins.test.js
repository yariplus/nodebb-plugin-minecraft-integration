// A server set to hide its plugins hides them everywhere (#207).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const Servers = h.load('lib/servers')

const plugins = JSON.stringify([{ name: 'LuckPerms', version: '5.4.0' }])

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0')
  db.setObject('mi:server:0:config', { name: 'Hidden', address: 'x:1', APIKey: 'k', hidePlugins: '1' })
  db.setObject('mi:server:0', { lastPing: Date.now(), timestamp: Date.now(), hasPlugins: '1', pluginList: plugins })
  await h.tick()
})

test('the plugin list route answers no plugins', async () => {
  const list = await h.call((d, n) => Servers.getServerPlugins('0', n))
  assert.deepStrictEqual(list, [])
})

test('the status has no plugins, and says so', async () => {
  const status = await h.call((d, n) => Servers.getServerStatus('0', n))
  assert.deepStrictEqual(status.pluginList, [])
  assert.strictEqual(status.hasPlugins, false)
})

test('a server that shows its plugins lists them', async () => {
  db.setObjectField('mi:server:0:config', 'hidePlugins', '0')
  await h.tick()

  const list = await h.call((d, n) => Servers.getServerPlugins('0', n))
  assert.deepStrictEqual(list.map(plugin => plugin.name), ['LuckPerms'])
})

// #282
test('the plugin list route has the plugins of the servers behind a proxy', async () => {
  await h.call((d, n) => Servers.setBackendStatus('0', 'b', { server: 'lobby', plugins: [{ name: 'Essentials', version: '2' }, { name: 'LuckPerms', version: '5' }] }, n))
  db.setObjectField('mi:server:0', 'lastPing', Date.now())
  await h.tick()

  const list = () => h.call((d, n) => Servers.getServerPlugins('0', n))
  assert.deepStrictEqual((await list()).map(plugin => plugin.name), ['Essentials', 'LuckPerms'])

  db.setObjectField('mi:server:0:config', 'hidePlugins', '1')
  await h.tick()
  assert.deepStrictEqual(await list(), [])
})
