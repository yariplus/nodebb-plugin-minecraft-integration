// The routes that docs/API.md says need the privilege to view users.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { stubs } = h
const routes = new Map()
const add = (path, middlewares, controller) => routes.set(path, [...middlewares, controller])

stubs['./src/routes/helpers'] = {
  setupPageRoute: (router, path, middlewares, controller) => add(`/api${path}`, middlewares, controller),
  setupApiRoute: (router, verb, path, middlewares, controller) => add(path, middlewares, controller),
}

const { init } = h.load('lib/routes/routes-helpers')
// As NodeBB's own middleware.
init(null, {
  canViewUsers: async (req, res, next) => {
    if (await stubs['./src/privileges'].global.can('view:users', req.uid)) return next()
    res.status(403).json({ error: '[[error:no-privileges]]' })
  },
}, null)
h.load('lib/routes/routes-players')()

// The status and data a route answers with.
const get = (route, params, uid) => new Promise(resolve => {
  const res = { code: 200, status (code) { this.code = code; return this }, json (body) { resolve({ code: this.code, body }) }, render (view, body) { this.json(body) } }
  const steps = routes.get(route)
  const run = i => steps[i]({ uid, params, query: {} }, res, () => run(i + 1))
  run(0)
})

const id = 'a'.repeat(32)

test.before(async () => {
  stubs['./src/privileges'].denied.add(0)
  await h.call(h.load('lib/players').markSeen, [{ id, name: 'Alice' }])
})

test('the players seen are listed only to those who may view users', async () => {
  for (const prefix of ['m', 'mc', 'minecraft', 'minecraft-integration']) {
    const route = `/api/${prefix}/players/seen/:time`

    const refused = await get(route, { time: '0' }, 0)
    assert.strictEqual(refused.code, 403)
    assert.strictEqual(JSON.stringify(refused.body).includes('Alice'), false)

    const { code, body } = await get(route, { time: '0' }, 1)
    assert.strictEqual(code, 200)
    assert.deepStrictEqual(body.data.map(player => player.name), ['Alice'])
  }
})

test('every player route checks the privilege', async () => {
  const paths = [...routes.keys()].filter(path => path.startsWith('/api/m/players/'))
  assert.strictEqual(paths.length, 4)

  for (const path of paths) assert.strictEqual((await get(path, { name: 'Alice', id, uid: '1', time: '0' }, 0)).code, 403, path)
})
