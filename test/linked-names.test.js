// Looking up the forum user of a player by name (users/name/:name) reads the
// linked players' names at most once a minute, not on every request.
const test = require('node:test')
const assert = require('node:assert')
const path = require('path')
const h = require('./helpers/harness')()

const { db, stubs } = h

const users = { 5: { uid: 5, username: 'yariplus', userslug: 'yariplus', picture: '' } }
stubs['./src/user'] = {
  getUserFields: (uid, fields, next) => setImmediate(() => next(null, users[uid] || null)),
  getUsersFields: async uids => uids.map(uid => users[uid] || {}),
}

// Linked groups have their own tests.
const groupsFile = path.join(h.dir, 'lib/linked-groups.js')
require.cache[groupsFile] = { id: groupsFile, filename: groupsFile, loaded: true, exports: { onLink: async () => {}, onUnlink: async () => {}, syncUser: async () => {} } }
const Users = h.load('lib/users')
const { link, unlink } = h.load('lib/players')

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const byName = name => h.call((d, n) => Users.getUserFromName(name, n))
const promise = fn => new Promise((resolve, reject) => fn(err => (err ? reject(err) : resolve())))

let reads = 0
const read = db.getObjectsFields
db.getObjectsFields = (keys, fields, next) => {
  if (keys.some(key => /^yuuid:[0-9a-f]{32}$/.test(key))) reads++
  read(keys, fields, next)
}

test.before(async () => {
  db.setObject(`yuuid:${A}`, { id: A, name: 'Alice' })
  db.setObject(`yuuid:${B}`, { id: B, name: 'Bob' })
  await h.tick()
  await promise(next => link(A, '5', next))
})

test('finds a linked player\'s user by name, in any case', async () => {
  assert.strictEqual((await byName('alice')).username, 'yariplus')
  assert.strictEqual(await byName('Bob'), undefined)
  assert.strictEqual(await byName('Nobody'), undefined)
})

test('many lookups read the linked players\' names once', async () => {
  reads = 0
  await Promise.all(Array.from({ length: 20 }, (_, i) => byName(`Nobody${i}`)))
  assert(reads <= 1, `read ${reads} times`)
})

test('a player linked or unlinked is found, or not, at once', async () => {
  await promise(next => link(B, '5', next))
  assert.strictEqual((await byName('bob')).username, 'yariplus')

  await promise(next => unlink(A, '5', next))
  assert.strictEqual(await byName('alice'), undefined)
})

test('the route finds a Bedrock player by a name with spaces and other letters', async () => {
  stubs['./src/privileges'] = { global: { can: async () => true } }
  const { user } = h.load('lib/controllers/controllers-users')
  const get = name => new Promise(resolve => user({ params: { name } }, {
    status: code => ({ json: () => resolve(code) }),
    render: (view, { data }) => resolve(data.username),
  }))
  const id = `${'0'.repeat(16)}0009000000000abc`
  db.setObject(`yuuid:${id}`, { id, name: '.ゲーマー 太郎' })
  await promise(next => link(id, '5', next))

  assert.strictEqual(await get('.ゲーマー 太郎'), 'yariplus')
  assert.strictEqual(await get('a:b'), 404)
})
