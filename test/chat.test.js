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
}

const C = h.load('lib/controllers/controllers-chat')
const W = h.load('lib/widgets/chat')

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

test('keeps the forum config for links on forums in a sub-folder (#225)', async () => {
  const widget = await h.call(W.render, { sid: 0, uid: 0, config: { relative_path: '/forum' } })
  const template = fs.readFileSync(path.join(h.dir, 'public/templates/partials/mi-chat-messages.tpl'), 'utf8')
  const html = await benchpress.compileRender(template, widget)
  assert(html.includes('href="/forum/user/web-u"'))
  assert(html.includes('src="/forum/api/minecraft-integration/sid/0/avatar/Notch/24"'))
})
