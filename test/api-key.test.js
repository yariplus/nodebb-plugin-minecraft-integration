// Finding the server an API key belongs to (#237).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const Servers = h.load('lib/servers')

const lookup = key => new Promise(resolve => Servers.getSidUsingAPIKey(key, (err, sid) => resolve({ err, sid })))

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0')
  db.sortedSetAdd('mi:servers', 1, '1')
  db.setObject('mi:server:0:config', { name: 'Zero', APIKey: 'key-zero' })
  db.setObject('mi:server:1:config', { name: 'One', APIKey: 'key-one' })
  await h.tick()
})

test('a key finds its server, server 0 too', async () => {
  assert.strictEqual((await lookup('key-zero')).sid, '0')
  assert.strictEqual((await lookup('key-one')).sid, '1')
})

test('a wrong or missing key is invalid', async () => {
  for (const key of ['nope', '', undefined, { length: 1 }]) {
    const { err } = await lookup(key)
    assert(err && err.invalidKey, String(key))
  }
})

test('known keys are found without reading every config', async () => {
  let reads = 0
  const getObjects = db.getObjects
  db.getObjects = (...args) => { reads++; return getObjects(...args) }

  await lookup('key-one')
  await lookup('key-one')

  db.getObjects = getObjects
  // One config each time, the one the index names.
  assert.strictEqual(reads, 2)
})

test('a changed key stops working, and the new one works', async () => {
  db.setObjectField('mi:server:1:config', 'APIKey', 'key-new')
  await h.tick()
  Servers.resetKeyIndex()

  assert((await lookup('key-one')).err.invalidKey)

  Servers.resetKeyIndex()
  assert.strictEqual((await lookup('key-new')).sid, '1')
})

test('a server\'s new key works at once after it is saved', async () => {
  const { setServerConfig } = h.load('lib/controllers/controllers-admin')
  assert((await lookup('key-saved-0123456789')).err.invalidKey)

  await h.call(setServerConfig, { sid: '1', config: { name: 'One', APIKey: 'key-saved-0123456789' } })
  assert.strictEqual((await lookup('key-saved-0123456789')).sid, '1')

  // Saved through another process of the forum.
  assert((await lookup('key-other')).err.invalidKey)
  await db.setObjectField('mi:server:1:config', 'APIKey', 'key-other')
  h.stubs['./src/pubsub'].publish('mi:server-configs-changed', {})
  assert.strictEqual((await lookup('key-other')).sid, '1')
})

test('a database error is not an invalid key', async () => {
  Servers.resetKeyIndex()
  const getObjects = db.getObjects
  db.getObjects = (keys, next) => setImmediate(() => next(new Error('down')))

  const { err } = await lookup('key-zero')

  db.getObjects = getObjects
  assert(err && !err.invalidKey)
})

test('the key of a disabled server says so over HTTP', async () => {
  const { writeAPI } = h.load('lib/middleware')
  db.setObject('mi:server:1:config', { name: 'One', APIKey: 'key-off', disable: '1' })
  await h.tick()
  const answer = key => new Promise(resolve => writeAPI({ body: { key } }, { status: code => ({ json: body => resolve([code, body.error]) }) }, () => resolve('next')))

  for (let i = 0; i < 2; i++) {
    Servers.resetKeyIndex()
    assert.deepStrictEqual(await answer('key-off'), [401, 'This server is disabled on the forum.'])
    assert.deepStrictEqual(await answer('key-wrong'), [401, 'Invalid API key.'])
  }
})
