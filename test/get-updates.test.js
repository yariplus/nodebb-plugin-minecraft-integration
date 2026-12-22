// The getUpdates socket call: what a page missed while its connection was
// lost.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const { getUpdates } = h.load('lib/controllers/controllers-servers')
const { createChat } = h.load('lib/chat')
const { setServerStatus } = { setServerStatus: (sid, status) => db.setObject(`mi:server:${sid}`, { lastPing: Date.now(), timestamp: Date.now(), ...status }) }

test.before(async () => {
  for (const sid of ['0', '1', '2']) db.sortedSetAdd('mi:servers', sid, sid)
  db.setObject('mi:server:0:config', { name: 'A', address: 'a.example' })
  db.setObject('mi:server:1:config', { name: 'B', address: 'b.example', disable: '1' })
  db.setObject('mi:server:2:config', { name: 'C', address: 'c.example' })
  for (const sid of ['0', '1', '2']) {
    setServerStatus(sid, { version: 'Paper', motd: `§aServer ${sid}`, icon: 'data:image/png;base64,xx' })
    await h.call(createChat, sid, { type: 'player', id: 'x', name: 'Notch', message: `hello ${sid}` })
  }
})

test('the statuses and chats asked for, and no more', async () => {
  const { statuses, chats } = await h.call(getUpdates, { sids: ['0', 0, 1, '7', 'x', null], chats: ['0', '1', '7'] })

  assert.deepStrictEqual(statuses.map(status => [String(status.sid), status.disabled]), [['0', false], ['1', true]])
  assert.strictEqual(statuses[0].motdPlainHTML, 'Server 0')
  assert(!('icon' in statuses[0]))
  // Nothing of a server that is turned off.
  assert(!JSON.stringify(statuses[1]).includes('Server 1'))
  assert.deepStrictEqual(chats.map(({ chats }) => chats.map(chat => chat.message)), [['hello 0']])
})

test('data that is not lists of ids gives nothing', async () => {
  for (const data of [null, undefined, 'x', { sids: 'x', chats: { length: 5 } }]) {
    assert.deepStrictEqual(await h.call(getUpdates, data), { statuses: [], chats: [] })
  }
})
