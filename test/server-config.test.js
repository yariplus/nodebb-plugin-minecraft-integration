// Saving a server in the ACP (#203): new servers get their id from the forum.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const { setServerConfig } = h.load('lib/controllers/controllers-admin')

const save = data => h.call(setServerConfig, data)
const config = (name, more) => ({ name, address: 'mc.example.com', APIKey: `key-${name}-0123456789`, ...more })

test('new servers never take the id of one that exists, also past ten servers', async () => {
  // Servers 0 to 11, as an older version may have made them.
  for (let sid = 0; sid <= 11; sid++) {
    db.sortedSetAdd('mi:servers', sid, String(sid))
    db.setObject(`mi:server:${sid}:config`, config(`Server ${sid}`))
  }
  await h.tick()

  const first = await save({ config: config('Added one') })
  const second = await save({ config: config('Added two') })

  assert.strictEqual(first.sid, '12')
  assert.strictEqual(second.sid, '13')

  for (let sid = 0; sid <= 11; sid++) {
    assert.strictEqual((await db.getObject(`mi:server:${sid}:config`)).name, `Server ${sid}`)
  }
  assert.strictEqual((await db.getObject('mi:server:12:config')).name, 'Added one')
  assert(await db.isSortedSetMember('mi:servers', '13'))
})

test('saving a server keeps its id and its place in the list', async () => {
  const before = await db.sortedSetScore('mi:servers', '10')
  const result = await save({ sid: '10', config: config('Renamed', { slug: 'renamed' }) })

  assert.strictEqual(result.sid, '10')
  assert.strictEqual((await db.getObject('mi:server:10:config')).name, 'Renamed')
  assert.strictEqual(await db.sortedSetScore('mi:servers', '10'), before)
  assert.strictEqual(Number(await db.sortedSetScore('mi:servers:slugs', 'renamed')), 10)
})

test('a server has one slug, and another server cannot take it', async () => {
  await save({ sid: '10', config: config('Renamed', { slug: 'other' }) })
  assert.strictEqual(await db.sortedSetScore('mi:servers:slugs', 'renamed'), null)

  await assert.rejects(save({ sid: '3', config: config('Three', { slug: 'other' }) }), /already used/)
  await assert.rejects(save({ config: config('New', { slug: 'other' }) }), /already used/)
})

test('a server id that does not exist is not saved', async () => {
  await assert.rejects(save({ sid: '99', config: config('Ghost') }))
  await assert.rejects(save({ sid: '1 OR 1', config: config('Ghost') }))
  assert.strictEqual(await db.getObject('mi:server:99:config'), null)
})

test('only the editor\'s fields are stored', async () => {
  await save({ sid: '4', config: config('Four', { evil: 'x', hidePlugins: 1, listPing: 0, disable: 1 }) })
  const stored = await db.getObject('mi:server:4:config')

  assert.strictEqual(stored.evil, undefined)
  assert.strictEqual(stored.hidePlugins, 1)
  assert.strictEqual(stored.listPing, 0)
  assert.strictEqual(stored.disable, 1)
})

test('a server of an older version keeps its slug, whatever its characters', async () => {
  db.setObject('mi:server:5:config', config('Five', { slug: 'my_server' }))
  db.sortedSetAdd('mi:servers:slugs', 5, 'my_server')
  await h.tick()

  await save({ sid: '5', config: config('Five again', { slug: 'my_server' }) })
  assert.strictEqual((await db.getObject('mi:server:5:config')).name, 'Five again')
  assert.strictEqual(Number(await db.sortedSetScore('mi:servers:slugs', 'my_server')), 5)

  await assert.rejects(save({ sid: '5', config: config('Five', { slug: 'my_other' }) }), /A slug needs/)
  await assert.rejects(save({ config: config('New', { slug: 'my_server' }) }), /A slug needs/)
})

test('an editor that was open for long saves only what was changed in it', async () => {
  const { sid, config: loaded } = await save({ config: config('Shared', { slug: 'shared' }) })

  // Meanwhile another admin makes a new key and disables the server.
  await save({ sid, config: { ...loaded, APIKey: 'key-new-0123456789', disable: 1 }, loaded })
  const result = await save({ sid, config: { ...loaded, name: 'Shared Two' }, loaded })

  assert.deepStrictEqual([result.config.name, result.config.APIKey, result.config.disable, result.config.slug], ['Shared Two', 'key-new-0123456789', 1, 'shared'])
  assert.strictEqual((await db.getObject(`mi:server:${sid}:config`)).APIKey, 'key-new-0123456789')

  // Two processes of the forum at once, neither seeing the other's change.
  const { getObject, setObject } = db
  let release
  const bothRead = new Promise(resolve => { release = resolve })
  db.getObject = async key => { const object = await getObject(key); await bothRead; return object }
  const before = await getObject(`mi:server:${sid}:config`)
  const slower = save({ sid, config: { ...before, slug: 'shared-two' }, loaded: before })
  await h.tick()
  await setObject(`mi:server:${sid}:config`, { address: 'new.example.com' })
  release()
  await slower
  db.getObject = getObject
  const both = await getObject(`mi:server:${sid}:config`)
  assert.deepStrictEqual([both.address, both.slug], ['new.example.com', 'shared-two'])
  assert.strictEqual(Number(await db.sortedSetScore('mi:servers:slugs', 'shared-two')), Number(sid))
  assert.strictEqual(await db.sortedSetScore('mi:servers:slugs', 'shared'), null)

  // Without what it was filled with, all of it is saved.
  await save({ sid, config: loaded })
  assert.strictEqual((await db.getObject(`mi:server:${sid}:config`)).APIKey, 'key-Shared-0123456789')
})

test('a new key needs 16 characters, and a server keeps the shorter one it has', async () => {
  await assert.rejects(save({ config: config('Short', { APIKey: 'x'.repeat(15) }) }), /at least 16/)
  const { sid, config: loaded } = await save({ config: config('Short', { APIKey: 'x'.repeat(16) }) })
  await assert.rejects(save({ sid, config: { ...loaded, APIKey: 'short' }, loaded }), /at least 16/)
  assert.strictEqual((await db.getObject(`mi:server:${sid}:config`)).APIKey, 'x'.repeat(16))

  // Stored by an older version.
  await db.setObjectField(`mi:server:${sid}:config`, 'APIKey', 'old')
  const old = { ...loaded, APIKey: 'old' }
  await save({ sid, config: { ...old, name: 'Renamed' }, loaded: old })
  await save({ sid, config: { ...old, name: 'Renamed again' } })
  await assert.rejects(save({ sid, config: { ...old, APIKey: 'older' }, loaded: old }), /at least 16/)
  const stored = await db.getObject(`mi:server:${sid}:config`)
  assert.deepStrictEqual([stored.name, stored.APIKey], ['Renamed again', 'old'])

  // One the forum makes is long enough.
  assert((await save({ config: config('Made', { APIKey: '' }) })).config.APIKey.length >= 16)
})
