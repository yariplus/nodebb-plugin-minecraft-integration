// Forum notifications sent to linked players in game (#81).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted, stubs, settings } = h
stubs['./src/user'] = { notifications: { getUnreadCount: async uid => (String(uid) === '5' ? 3 : 0) } }

const N = h.load('lib/notifications')

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0'); db.sortedSetAdd('mi:servers', 1, '1')
  // Each server's connections are in its room; a room nobody joined reaches no one.
  db.setObject('mi:server:0:config', { name: 'A' })
  db.setObject('mi:server:1:config', { name: 'B' })
  db.sortedSetAdd('mi:server:0:players', 0, 'Notch:aaa'); db.sortedSetAdd('mi:server:1:players', 0, 'Notch:aaa')
  db.sortedSetAdd('uid:5:yuuids', 1, 'aaa'); db.sortedSetAdd('yuuid:aaa:uids', 5, '5')
  settings.gameNotifications = 1
  await h.tick()
})

test('a notification goes to the linked player, as plain text', async () => {
  N.onNotificationPushed({ notification: { bodyShort: '<strong>bob</strong> replied to &quot;Hi &amp; bye&quot; §c', path: '/post/3' }, uids: [5, 6] })
  await h.tick(300)

  const sent = emitted.filter(e => e.ev === 'eventNotification')
  assert.deepStrictEqual(sent.map(e => e.room).sort(), ['mi_server_0', 'mi_server_1'])
  assert.strictEqual(sent[0].d.id, 'aaa')
  assert.deepStrictEqual(sent[0].d, { id: 'aaa', name: 'Notch', message: 'bob replied to "Hi & bye"', url: '/post/3', unread: 3 })
})

test('a joining player hears about unread notifications, unless turned off', async () => {
  emitted.length = 0
  N.onPlayerJoin('0', 'aaa', 'Notch')
  await h.tick(300)
  assert(emitted[0].d.message.includes('3 unread'))

  emitted.length = 0
  settings.gameNotifications = 0
  N.onPlayerJoin('0', 'aaa', 'Notch')
  await h.tick(200)
  assert.strictEqual(emitted.length, 0)
})
