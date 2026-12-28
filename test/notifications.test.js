// Forum notifications sent to linked players in game (#81).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted, stubs, settings } = h
const counted = []
stubs['./src/user'] = { notifications: { getUnreadCount: async uid => { counted.push(String(uid)); return String(uid) === '5' ? 3 : 0 } } }

const N = h.load('lib/notifications')
const { serverRoom } = h.load('lib/middleware')
// A server's connections joined its room with its API key.
const room = sid => serverRoom(sid, `key${sid}`)

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0'); db.sortedSetAdd('mi:servers', 1, '1')
  // Each server's connections are in its room; a room nobody joined reaches no one.
  db.setObject('mi:server:0:config', { name: 'A', APIKey: 'key0' })
  db.setObject('mi:server:1:config', { name: 'B', APIKey: 'key1' })
  // A proxy (server 1, which pinged last) and its backend (server 0) both list Notch.
  db.setObject('mi:server:0', { lastPing: 1000 })
  db.setObject('mi:server:1', { lastPing: 2000 })
  db.sortedSetAdd('mi:server:0:players', 0, 'Notch:aaa'); db.sortedSetAdd('mi:server:1:players', 0, 'Notch:aaa')
  db.sortedSetAdd('uid:5:yuuids', 1, 'aaa'); db.sortedSetAdd('yuuid:aaa:uids', 5, '5')
  // uid 7's player is not online.
  db.sortedSetAdd('uid:7:yuuids', 1, 'bbb'); db.sortedSetAdd('yuuid:bbb:uids', 5, '7')
  settings.gameNotifications = 1
  await h.tick()
})

test('a notification goes to the linked player once, as plain text', async () => {
  N.onNotificationPushed({ notification: { bodyShort: '<strong>bob</strong> replied to &quot;Hi &amp; bye&quot; §c', path: '/post/3' }, uids: [5, 6, 7] })
  await h.tick(300)

  const sent = emitted.filter(e => e.ev === 'eventNotification')
  assert.deepStrictEqual(sent.map(e => e.room), [room(1)])
  assert.deepStrictEqual(sent[0].d, { id: 'aaa', name: 'Notch', message: 'bob replied to "Hi & bye"', url: '/post/3', unread: 3 })
  // Only users with a player online have their unread notifications counted.
  assert.deepStrictEqual(counted, ['5'])
})

test('a joining player hears about unread notifications once, unless turned off', async () => {
  emitted.length = 0
  N.onPlayerJoin('0', 'aaa', 'Notch')
  await h.tick(300)
  assert.strictEqual(emitted.length, 1)
  assert(emitted[0].d.message.includes('3 unread'))

  // The same player joining the proxy's other server entry at once.
  N.onPlayerJoin('1', 'aaa', 'Notch')
  await h.tick(300)
  assert.strictEqual(emitted.length, 1)

  // Later on they do, though the database has not removed the mark yet.
  db.setObjectField('mi:yuuid:aaa:join-notice', 'at', Date.now() - 16000)
  N.onPlayerJoin('0', 'aaa', 'Notch')
  await h.tick(300)
  assert.strictEqual(emitted.length, 2)

  db.delete('mi:yuuid:aaa:join-notice')
  emitted.length = 0
  settings.gameNotifications = 0
  N.onPlayerJoin('0', 'aaa', 'Notch')
  await h.tick(200)
  assert.strictEqual(emitted.length, 0)
})

test('the characters the forum writes as entities are shown as themselves', () => {
  assert.strictEqual(N.toPlainText('a &#x3D; b &#x2F; &#x60;c&#x60; 100&#37; &lsqb;x&rsqb; &#44; &apos;'), "a = b / `c` 100% [x] , '")
  // Decoded once, and nothing that would break the line.
  assert.strictEqual(N.toPlainText('&amp;lt;b&amp;gt; &unknown; x&#10;y&#xd800;&#x110000;'), '&lt;b&gt; &unknown; xy')
})

test('one unread notification is not "1 notifications"', async () => {
  emitted.length = 0
  settings.gameNotifications = 1
  stubs['./src/user'].notifications.getUnreadCount = async () => 1
  await db.delete('mi:yuuid:aaa:join-notice')

  N.onPlayerJoin('0', 'aaa', 'Notch')
  await h.tick(300)
  assert.deepStrictEqual(emitted.map(e => e.d.message), ['You have 1 unread notification on the forum.'])
})
