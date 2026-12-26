// Answers of the API aren't translated, so an error has to be plain text. A
// translation key would reach other apps as it is.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const players = h.load('lib/controllers/controllers-players')
const users = h.load('lib/controllers/controllers-users')

const get = (controller, params, uid = 1) => new Promise(resolve => {
  const res = { code: 200, status (code) { this.code = code; return this }, json (body) { resolve({ code: this.code, body }) }, render (view, body) { this.json(body) } }
  controller({ uid, params, query: {} }, res)
})

test('errors of the player and user routes are plain text', async () => {
  h.stubs['./src/privileges'].denied.add(0)

  const id = '0'.repeat(31) + '1'
  const answers = [
    [404, await get(players.player, { id: 'x' })],
    [404, await get(players.player, { name: '' })],
    [404, await get(players.user, { uid: 'x' })],
    [400, await get(players.seen, { time: 'x' })],
    [404, await get(users.user, { id: 'x' })],
    [404, await get(users.user, { id })],
    [404, await get(users.user, { name: 'zz' })],
    [403, await get(users.user, { name: 'zz' }, 0)],
  ]

  for (const [code, answer] of answers) {
    assert.strictEqual(answer.code, code)
    assert.match(answer.body.error, /^[A-Z][^[\]]+\.$/)
  }
})
