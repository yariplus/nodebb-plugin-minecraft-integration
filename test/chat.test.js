// The chat widget and the chat the server sends (#80).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db, emitted, stubs } = h
stubs['./src/user'] = {
  getUserField: (uid, field, next) => setImmediate(() => next(null, 'web<u>')),
  getUsersFields: (uids, fields, next) => setImmediate(() => next(null, uids.map(uid => ({ uid, username: 'web<u>', userslug: 'web-u', picture: '' })))),
  // uid 8 is banned and uid 9 muted.
  bans: { isBanned: async uid => parseInt(uid, 10) === 8 },
  checkMuted: async uid => { if (parseInt(uid, 10) === 9) throw new Error('[[error:user-muted-indefinitely]]') },
}

const C = h.load('lib/controllers/controllers-chat')
const W = h.load('lib/widgets/chat')

// The users who send web chat have a linked player, but 11.
for (const uid of [7, 8, 9, 10]) db.sortedSetAdd(`uid:${uid}:yuuids`, 1, `player${uid}`)
const { getChats } = h.load('lib/chat')

test('stores player, broadcast and web chat, and formats it safely', async () => {
  // Messages stored before chat had types: one from the web, one from a player.
  db.setObject('mi:server:0:chat:111', { id: 'uuid', name: 'old', message: 'legacy web', date: 111 })
  db.sortedSetAdd('mi:server:0:chat', 111, '111')
  db.setObject('mi:server:0:chat:112', { id: 'abc', name: 'oldp', message: 'legacy player', date: 112 })
  db.sortedSetAdd('mi:server:0:chat', 112, '112')

  await h.call(C.playerChat, { sid: 0, id: '069a', name: 'Notch', message: '§cRed <script>x</script>' })
  await h.call(C.playerChat, { sid: 0, type: 'broadcast', name: 'Server', message: '§lRestart soon' })
  await h.call(C.playerChat, { sid: 0, type: 'broadcast', message: 'no name' })
  // A player message without an id is dropped: not among the six below.
  await h.call(C.playerChat, { sid: 0, name: 'noid', message: 'dropped' }).catch(() => {})
  db.setObject('mi:server:0:config', { name: 'S' })
  await h.call(C.web, { socket: { uid: 7 }, sid: 0, message: '<b>hi</b> §cweb' })
  await h.tick()

  const widget = await h.call(W.render, { sid: 0, uid: 0, hideTimes: 'on' })
  assert.deepStrictEqual(widget.chats.map(c => c.type).sort(), ['broadcast', 'broadcast', 'player', 'player', 'web', 'web'])
  assert(!widget.chats.some(c => c.html.includes('<script') || c.html.includes('<b>')))
  assert.strictEqual(widget.showTimes, false)
  assert.strictEqual(widget.showAvatars, true)
  assert.strictEqual(widget.height, 200)

  const live = emitted.filter(e => e.ev === 'mi.PlayerChat')
  assert.strictEqual(live.length, 4)
  assert(live.every(e => e.d.chat.html !== undefined))

  benchpress.registerHelper('buildAvatar', user => `<span class="avatar">${user.username.replace(/</g, '&lt;')}</span>`)
  const template = fs.readFileSync(path.join(h.dir, 'public/templates/partials/mi-chat-messages.tpl'), 'utf8')
  const html = await benchpress.compileRender(template, { ...widget, config: { relative_path: '' } })
  assert(!html.includes('<script>') && !html.includes('<u>'))
  assert(html.includes('href="/user/web-u"><span class="avatar">'))
  assert(html.includes('fa-bullhorn'))
  assert(html.includes('/sid/0/avatar/Notch/24'))
})

test('broadcasts can be hidden', async () => {
  const widget = await h.call(W.render, { sid: 0, uid: 0, hideBroadcasts: 'on' })
  assert(!widget.chats.some(c => c.isBroadcast))
})

// #196: a date out of range is replaced when it comes, and one stored before
// that check is shown without a time.
test('a chat with a date out of range is stored with the forum\'s time', async () => {
  const before = Date.now()
  await h.call(C.playerChat, { sid: 1, id: '069a', name: 'Notch', message: 'far future', date: 99999999999999999 })
  await h.call(C.playerChat, { sid: 1, id: '069a', name: 'Notch', message: 'nanoseconds', date: before * 1e6 })
  await h.call(C.playerChat, { sid: 1, id: '069a', name: 'Notch', message: 'not a number', date: 'soon' })
  await h.call(C.playerChat, { sid: 1, id: '069a', name: 'Notch', message: 'a little off', date: before - 60000 })

  const { chats } = await h.call((d, n) => getChats(1, 10, n))
  const dates = Object.fromEntries(chats.map(c => [c.message, c.date]))
  for (const message of ['far future', 'nanoseconds', 'not a number']) assert(dates[message] >= before && dates[message] <= Date.now(), message)
  assert.strictEqual(dates['a little off'], before - 60000)
})

test('a stored chat with a date out of range does not stop the chat', async () => {
  db.setObject('mi:server:2:chat:n1', { type: 'player', id: '069a', name: 'Notch', message: 'bad date', date: '99999999999999999' })
  db.sortedSetAdd('mi:server:2:chat', 1, 'n1')
  await h.tick()

  const { chats } = await h.call((d, n) => getChats(2, 10, n))
  assert.strictEqual(chats[0].time, '')

  const widget = await h.call(W.render, { sid: 2, uid: 0 })
  assert.strictEqual(widget.chats.length, 1)
})

test('keeps the forum config for links on forums in a sub-folder (#225)', async () => {
  const widget = await h.call(W.render, { sid: 0, uid: 0, config: { relative_path: '/forum' } })
  const template = fs.readFileSync(path.join(h.dir, 'public/templates/partials/mi-chat-messages.tpl'), 'utf8')
  const html = await benchpress.compileRender(template, widget)
  assert(html.includes('href="/forum/user/web-u"'))
  assert(html.includes('src="/forum/api/minecraft-integration/sid/0/avatar/Notch/24"'))
})

test('banned and muted users can\'t send web chat to the game', async () => {
  db.setObject('mi:server:3:config', { name: 'C' })
  emitted.length = 0

  await assert.rejects(h.call(C.web, { socket: { uid: 8 }, sid: 3, message: 'hi' }), /user-banned/)
  await assert.rejects(h.call(C.web, { socket: { uid: 9 }, sid: 3, message: 'hi' }), /user-muted/)

  assert.deepStrictEqual(emitted.filter(e => e.ev === 'eventWebChat'), [])
  assert.strictEqual(await db.sortedSetCard('mi:server:3:chat'), 0)

  // Anyone else still can.
  await h.call(C.web, { socket: { uid: 10 }, sid: 3, message: 'hi' })
  assert.strictEqual(await db.sortedSetCard('mi:server:3:chat'), 1)
})

test('users without a linked player can\'t send web chat to the game', async () => {
  db.setObject('mi:server:4:config', { name: 'D' })
  emitted.length = 0

  await assert.rejects(h.call(C.web, { socket: { uid: 11 }, sid: 4, message: 'hi' }), /no-privileges/)
  assert.deepStrictEqual(emitted.filter(e => e.ev === 'eventWebChat' || e.ev === 'mi.PlayerChat'), [])
  assert.strictEqual(await db.sortedSetCard('mi:server:4:chat'), 0)

  db.sortedSetAdd('uid:11:yuuids', 1, 'player11')
  await h.call(C.web, { socket: { uid: 11 }, sid: 4, message: 'hi' })
  assert.strictEqual(await db.sortedSetCard('mi:server:4:chat'), 1)
})

// #283: their faces are drawn from the skins the server sent.
test('chat from a pocket server\'s player shows the face the server sent', async () => {
  // One whose status says it is a pocket server, and one with a pocket player in its list.
  db.setObject('mi:server:5', { pocket: '1' })
  db.sortedSetAdd('mi:server:6:players', 0, 'PocketGuy:pocket:0000pe1')
  await h.tick()
  for (const sid of [5, 6]) await h.call(C.playerChat, { sid, id: '0000-pe1', name: 'PocketGuy', message: 'hi' })
  await h.call(C.playerChat, { sid: 6, id: '069a', name: 'Notch', message: 'hi' })

  const template = fs.readFileSync(path.join(h.dir, 'public/templates/partials/mi-chat-messages.tpl'), 'utf8')
  const show = async sid => benchpress.compileRender(template, { ...(await h.call(W.render, { sid, uid: 0 })), config: { relative_path: '' } })

  for (const sid of [5, 6]) assert((await show(sid)).includes('integration/pocketavatar/PocketGuy/24"'))
  assert((await show(6)).includes('/sid/6/avatar/Notch/24"'))
})
