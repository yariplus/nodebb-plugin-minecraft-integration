// Deleting stored avatars in the ACP.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const Avatars = h.load('lib/avatars')
const stored = () => [...db.store.keys()].filter(key => key.startsWith('mi:avatar:')).sort()

const members = ['mojang:Notch', 'minotar:Notch', 'Old', 'mojang:jeb_']
const fill = async () => {
  await db.sortedSetAdd('mi:avatars', members.map(() => 1), members)
  for (const member of members) await db.set(`mi:avatar:${member}`, 'png')
}

test('a deleted avatar is gone, and only that one', async () => {
  await fill()
  await h.call(Avatars.deleteAvatar, { name: 'Notch', source: 'mojang' })
  // Before the callback, not some time after it.
  assert.deepStrictEqual(await db.getSortedSetRange('mi:avatars', 0, -1), ['minotar:Notch', 'Old', 'mojang:jeb_'])
  assert.deepStrictEqual(stored(), ['mi:avatar:Old', 'mi:avatar:minotar:Notch', 'mi:avatar:mojang:jeb_'])
})

test('one listed without a source, from an older version, can be deleted', async () => {
  await h.call(Avatars.deleteAvatar, { name: 'Old' })
  assert(!(await db.isSortedSetMember('mi:avatars', 'Old')))
  assert(!stored().includes('mi:avatar:Old'))
})

test('clearing all avatars removes every one, and says when it fails', async () => {
  await fill()
  // The skins the Mojang avatars are drawn from.
  await db.sortedSetAdd('mi:skins', Date.now(), 'Notch')
  await db.set('mi:skin:Notch', 'png')
  await h.call(Avatars.resetAvatars, {})
  assert(!db.store.has('mi:skin:Notch'))
  assert.deepStrictEqual(stored(), [])
  assert.deepStrictEqual(await db.getSortedSetRange('mi:avatars', 0, -1), [])

  await fill()
  const { deleteAll } = db
  db.deleteAll = (keys, next) => next(new Error('Database down.'))
  await assert.rejects(h.call(Avatars.resetAvatars, {}), /Database down/)
  await assert.rejects(h.call(Avatars.deleteAvatar, { name: 'Notch' }), /Database down/)
  db.deleteAll = deleteAll
})
