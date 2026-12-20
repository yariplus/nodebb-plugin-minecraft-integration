// Live updates reach every visitor, guests included (#204).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const Sockets = h.load('lib/sockets')

test('status, ping, players, chat and time go to signed-in users and guests', () => {
  h.emitted.length = 0

  Sockets.sendStatusToUsers({ sid: 0 })
  Sockets.sendPingToUsers({ sid: 0 })
  Sockets.sendPlayerJoinToUsers({ sid: 0 })
  Sockets.sendPlayerQuitToUsers({ sid: 0 })
  Sockets.sendPlayerChatToUsers({ sid: 0 })
  Sockets.sendTimeToUsers({ sid: 0 })

  assert.deepStrictEqual(h.emitted.map(e => e.ev), ['mi.status', 'mi.ping', 'mi.PlayerJoin', 'mi.PlayerQuit', 'mi.PlayerChat', 'mi.time'])
  for (const e of h.emitted) assert.deepStrictEqual(e.room, ['online_users', 'online_guests'])
})
