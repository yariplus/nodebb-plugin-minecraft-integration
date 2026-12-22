// Vote clicks and the vote list widget (#66).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const V = h.load('lib/votes')
const W = h.load('lib/widgets/vote-list')
const { voteServices } = h.load('lib/utils')

test('counts clicks per site and day, unique by user', async () => {
  assert.strictEqual(voteServices.length, 24)

  h.db.sortedSetAdd('mi:servers', 0, '0')
  await h.tick()

  await h.call(V.recordClick, { sid: 0, service: 'topg.org', socket: { uid: 5 } })
  await h.call(V.recordClick, { sid: 0, service: 'topg.org', socket: { uid: 5 } })
  await h.call(V.recordClick, { sid: 0, service: 'topg.org', socket: { uid: 0 } })
  await h.call(V.recordClick, { sid: 0, service: 'planetminecraft_com', socket: { uid: 6 } })
  await assert.rejects(h.call(V.recordClick, { sid: 0, service: 'evil.com', socket: { uid: 5 } }))

  const clicks = await h.call(V.getClicks, { sid: 0 })
  assert.deepStrictEqual(clicks[0].services['topg.org'], { clicks: 3, unique: 1 })
  assert.deepStrictEqual(clicks[0].services.planetminecraft_com, { clicks: 1, unique: 1 })
})

test('two clicks at once are one user\'s, and who clicked is kept for two days', async () => {
  const { expire } = h.db
  const kept = {}
  h.db.expire = (key, seconds, next) => { kept[key] = seconds; return expire(key, seconds, next) }

  await Promise.all([1, 2, 3].map(() => h.call(V.recordClick, { sid: 0, service: 'minepick.com', socket: { uid: 7 } })))
  h.db.expire = expire

  assert.deepStrictEqual((await h.call(V.getClicks, { sid: 0 }))[0].services['minepick.com'], { clicks: 3, unique: 1 })
  assert.deepStrictEqual(Object.entries(kept).filter(([key]) => key.endsWith(':users')).map(([key, seconds]) => seconds), [2 * 24 * 60 * 60])

  // A deleted user is not in the list any more, and still counted.
  await V.forgetUser(7)
  assert.deepStrictEqual(await h.call((d, n) => V.getVotedToday(0, 7, n)), [])
  assert.deepStrictEqual(await h.call((d, n) => V.getVotedToday(0, 5, n)), ['topg.org'])
  assert.strictEqual((await h.call(V.getClicks, { sid: 0 }))[0].services['minepick.com'].unique, 1)
})

test('the widget links only http(s) sites, and marks those voted on today', async () => {
  const widget = await h.call(W.render, { sid: 0, uid: 5, 'votelink-topg.org': 'https://topg.org/x', 'votelink-minepick.com': 'https://minepick.com/y', 'votelink-gametracker.com': 'javascript:alert(1)' })
  assert.deepStrictEqual(widget.services.map(s => [s.service, s.voted]), [['topg.org', true], ['minepick.com', false]])

  const guest = await h.call(W.render, { sid: 0, uid: 0, 'votelink-topg.org': 'https://topg.org/x' })
  assert.strictEqual(guest.services[0].voted, false)
})

test('clicks for a server that does not exist are refused, and leave nothing behind', async () => {
  await assert.rejects(h.call(V.recordClick, { sid: 99, service: 'topg.org', socket: { uid: 5 } }))

  assert.strictEqual(h.db.store.has('mi:server:99:votes'), false)
})
