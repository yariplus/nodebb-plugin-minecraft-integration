// The default server, 0, is added only to a forum that has no servers (#202).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, stubs } = h
stubs['./src/user'] = {}
stubs['./src/routes/helpers'] = new Proxy({}, { get: () => () => {} })
h.load('lib/config')
const { load } = require('../library')

// Routes and widgets are added to whatever is given.
const anything = new Proxy(function () {}, { get: () => anything, apply: () => anything })

const start = () => new Promise((resolve, reject) => load({ app: anything, middleware: anything, router: anything }, err => (err ? reject(err) : resolve())))

test('server 0 is added to a forum without servers, once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })

  await start()
  const config = db.store.get('mi:server:0:config')
  assert(config.APIKey && config.name)
  const score = db.store.get('mi:servers').get('0')

  // A restart neither changes its key nor moves it in the list.
  await start()
  assert.strictEqual(db.store.get('mi:server:0:config').APIKey, config.APIKey)
  assert.strictEqual(db.store.get('mi:servers').get('0'), score)
})

test('a deleted server 0 is not added again while other servers exist', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })

  db.store.delete('mi:server:0:config')
  db.store.get('mi:servers').delete('0')
  db.sortedSetAdd('mi:servers', 1, '1')

  await start()
  assert(!db.store.has('mi:server:0:config'))
  assert.deepStrictEqual([...db.store.get('mi:servers').keys()], ['1'])
})
