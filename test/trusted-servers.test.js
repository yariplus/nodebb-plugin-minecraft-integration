// The Trusted switch of a server (#249): who is sent notifications, and who
// sets the prefix and name shown for a player.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted, stubs, settings } = h
stubs['./src/user'] = {
  notifications: { getUnreadCount: async () => 3 },
  getUserFields: (uid, fields, next) => next(null, { uid, username: 'alice', userslug: 'alice' }),
  getSettings: async () => ({}),
}
stubs['./src/privileges'] = {}

const N = h.load('lib/notifications')
const C = h.load('lib/controllers/controllers-servers')
const Players = h.load('lib/players')
const Users = h.load('lib/controllers/controllers-users')
const { setServerConfig } = h.load('lib/controllers/controllers-admin')
const { serverRoom } = h.load('lib/middleware')

const NOTCH = { name: 'Notch', id: '069a79f444e94726a5befca90e38aaf5' }
const BEDROCK = '00000000000000000009000000000001'
const HOME = '0'
const OTHER = '1'

const room = sid => serverRoom(sid, `key${sid}`)
const trust = (sid, trusted) => db.setObjectField(`mi:server:${sid}:config`, 'trusted', trusted)
const join = (sid, prefix, more) => h.call(C.join, { sid, ...NOTCH, displayName: `${prefix}Notch`, prefix, ...more })
const stored = () => db.getObject(`yuuid:${NOTCH.id}`)
const prefix = () => new Promise((resolve, reject) => Players.getPrefixByUid(5, (err, html) => (err ? reject(err) : resolve(html))))
const notified = () => emitted.filter(e => e.ev === 'eventNotification').map(e => e.room)
const push = async () => {
  emitted.length = 0
  N.onNotificationPushed({ notification: { bodyShort: 'hi', path: '/post/3' }, uids: [5] })
  await h.tick()
  return notified()
}

global.fetch = async () => new global.Response(JSON.stringify(NOTCH), { status: 200, headers: { 'content-type': 'application/json' } })

test.beforeEach(async () => {
  db.store.clear()
  settings.gameNotifications = 1
  for (const sid of [HOME, OTHER]) {
    await db.sortedSetAdd('mi:servers', Number(sid), sid)
    // As saved before the switch existed.
    await db.setObject(`mi:server:${sid}:config`, { name: `Server ${sid}`, APIKey: `key${sid}` })
  }
  await db.sortedSetAdd('uid:5:yuuids', 1, NOTCH.id)
  await db.sortedSetAdd(`yuuid:${NOTCH.id}:uids`, 1, '5')
  emitted.length = 0
})

test('a server without the setting is trusted, and saving keeps what was chosen', async () => {
  await join(OTHER, 'any')
  assert.strictEqual((await stored()).prefix, 'any')

  const { sid, config: loaded } = await h.call(setServerConfig, { config: { name: 'Server', APIKey: 'x'.repeat(16) } })
  assert.strictEqual(loaded.trusted, 1)
  await h.call(setServerConfig, { sid, config: { ...loaded, trusted: 0 }, loaded })
  const result = await h.call(setServerConfig, { sid, config: { ...loaded, name: 'Renamed' }, loaded })
  assert.deepStrictEqual([result.config.name, result.config.trusted], ['Renamed', 0])
})

test('notifications go to the trusted server, also when another one pinged later', async () => {
  for (const sid of [HOME, OTHER]) await db.sortedSetAdd(`mi:server:${sid}:players`, 0, `Notch:${NOTCH.id}`)
  await db.setObject(`mi:server:${HOME}`, { lastPing: 1000 })
  await db.setObject(`mi:server:${OTHER}`, { lastPing: 2000 })
  assert.deepStrictEqual(await push(), [room(OTHER)])

  // On Redis a stored number comes back as text.
  await trust(OTHER, '0')
  assert.deepStrictEqual(await push(), [room(HOME)])

  await trust(HOME, 0)
  assert.deepStrictEqual(await push(), [])
})

test('a join on an untrusted server gets no unread count, and does not use up the next one', async () => {
  await trust(OTHER, 0)
  await join(OTHER, '')
  await h.tick()
  assert.deepStrictEqual(notified(), [])

  await join(HOME, '')
  await h.tick()
  assert.deepStrictEqual(notified(), [room(HOME)])
})

test('an untrusted server does not change what is stored of a player', async () => {
  await trust(OTHER, 0)
  await join(HOME, 'home')
  await join(OTHER, 'fake')
  await h.call(C.status, { sid: OTHER, players: [{ ...NOTCH, prefix: 'fake' }] })
  await h.call(C.quit, { sid: OTHER, ...NOTCH, prefix: 'fake' })
  await h.tick()

  const { prefix, displayName, joinedSid } = await stored()
  assert.deepStrictEqual([prefix, displayName, joinedSid], ['home', 'homeNotch', HOME])

  // The trusted one still does.
  await h.call(C.status, { sid: HOME, players: [{ ...NOTCH, prefix: 'new' }] })
  await h.tick()
  assert.strictEqual((await stored()).prefix, 'new')
})

test('of a player only seen on an untrusted server, the id and name are stored', async () => {
  await trust(OTHER, 0)
  await join(OTHER, 'fake')
  assert.deepStrictEqual(await stored(), NOTCH)
})

test('an untrusted server cannot rename a stored player Mojang is not asked about', async () => {
  await trust(OTHER, 0)
  await join(HOME, 'home')
  await join(OTHER, 'fake', { name: 'Fake', pocket: true })
  assert.strictEqual((await stored()).name, 'Notch')

  for (const name of ['.Steve', '.Fake']) await h.call(C.join, { sid: OTHER, id: BEDROCK, name, displayName: name })
  assert.strictEqual((await db.getObject(`yuuid:${BEDROCK}`)).name, '.Steve')
})

test('what a server set is not shown once it is no longer trusted', async () => {
  const profile = () => new Promise((resolve, reject) => Users.profile({ query: {}, uid: 5 }, {
    locals: { userData: { uid: 5, username: 'alice' } },
    render: (template, data) => resolve(data.players[0].prefix),
  }, reject))
  settings.showPrefixes = settings.showDisplayNames = 1
  const post = async () => (await h.load('lib/hooks').filter.posts.customProfileInfo({ uid: 5, profile: [] })).profile[0].content

  await join(OTHER, 'fake')
  assert.match(await prefix(), /fake/)
  assert.match(await profile(), /fake/)
  assert.match(await post(), /fake/)

  await trust(OTHER, 0)
  assert.strictEqual(await prefix(), '')
  assert.strictEqual(await profile(), '')
  assert.doesNotMatch(await post(), /fake/)
  assert.match(await post(), /Notch/)

  await join(HOME, 'home')
  assert.match(await prefix(), /home/)
})
