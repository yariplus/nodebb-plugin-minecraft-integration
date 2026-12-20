// The pings API: anyone can ask for a day of pings, so the reply lists the
// players of the newest pings only, and never more than 10,000 in all.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const Servers = h.load('lib/servers')
const C = h.load('lib/controllers/controllers-servers')

const player = i => ({ id: i.toString(16).padStart(32, '0'), name: `P${i}`, displayName: `§6[VIP] P${i}`, prefix: '§6[VIP] ', groups: ['default', 'vip'] })

const store = (sid, minutes, players, extra = {}) => {
  const now = Math.floor(Date.now() / 60000) * 60000
  for (let i = 0; i < minutes; i++) {
    const t = now - i * 60000
    db.sortedSetAdd(`mi:server:${sid}:pings`, t, String(t))
    db.setObject(`mi:server:${sid}:ping:${t}`, { players: JSON.stringify(players), tps: 20, count: players.length, ...extra })
  }
}

const reply = (sid, last) => new Promise(resolve => C.pings({ params: { sid, last } }, { render: (tpl, data) => resolve(data.data) }))

test('a day of pings lists the players of the newest 30 only, as id and name', async () => {
  store('0', 1440, [player(1), player(2)])
  await h.tick()

  const pings = await reply('0', '1440')
  assert.strictEqual(pings.length, 1440)
  assert(pings.every(ping => ping.count === 2 && ping.tps === 20 && typeof ping.humanTime === 'string'))
  assert(pings.slice(0, 30).every(ping => ping.players.length === 2))
  assert(pings.slice(30).every(ping => ping.players === undefined))
  assert.deepStrictEqual(pings[0].players[0], { id: player(1).id, name: 'P1' })
  // Newest first.
  assert(pings[0].timestamp > pings[1].timestamp)
})

test('a reply lists at most 10,000 players in all', async () => {
  store('1', 40, Array.from({ length: 4000 }, (_, i) => player(i)))
  await h.tick()

  const pings = await reply('1', '40')
  const listed = pings.reduce((sum, ping) => sum + (ping.players ? ping.players.length : 0), 0)
  assert.strictEqual(listed, 8000)
  assert(pings.every(ping => ping.count === 4000))
})

test('pings stored before the count was kept are counted from their players', async () => {
  store('2', 40, [player(1), player(2), player(3)], { count: undefined })
  for (const key of db.store.keys()) if (key.startsWith('mi:server:2:ping:')) delete db.store.get(key).count
  await h.tick()

  const pings = await h.call((d, n) => Servers.getServerPings('2', 39, n))
  assert.strictEqual(pings.length, 40)
  assert(pings.every(ping => ping.count === 3))
})
