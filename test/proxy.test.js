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
