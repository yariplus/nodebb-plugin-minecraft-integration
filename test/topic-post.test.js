// "Require link": who may post with no linked player. And what the plugin
// adds to the page's header.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, stubs } = h
stubs['./src/user'] = { isAdminOrGlobalMod: async uid => uid === 1 }

const Hooks = h.load('lib/hooks')
const A = 'a'.repeat(32)

test('a post needs a linked player, except of staff, guests and from the post queue', async () => {
  const { post } = Hooks.filter.topic
  h.settings.requireLink = 1
  db.sortedSetAdd('uid:6:yuuids', 1, A)
  await h.tick()

  await assert.rejects(post({ uid: 5 }), /error_link_required/)
  for (const data of [{ uid: 1 }, { uid: 0 }, { uid: 6 }]) assert.strictEqual(await post(data), data)

  // The moderator who accepts it can do nothing about the author's link.
  const queued = { uid: 5, fromQueue: true }
  assert.strictEqual(await post(queued), queued)

  h.settings.requireLink = 0
  assert.deepStrictEqual(await post({ uid: 5 }), { uid: 5 })
})

test('the user in the header stays as NodeBB escaped it', async () => {
  const templateData = { user: { uid: 6, fullname: '[[error:not-logged-in]]' }, userJSON: 'as NodeBB made it' }
  await h.call(Hooks.filter.middleware.renderHeader, { templateData })
  assert.strictEqual(templateData.userJSON, 'as NodeBB made it')
  assert.strictEqual(templateData.user.players.length, 1)
})
