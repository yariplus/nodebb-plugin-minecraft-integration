// The data of version 0.7, in the form it has now.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')({ realSettings: true })

const { db } = h
const { convertOldData } = h.load('lib/old-data')
const Config = h.load('lib/config')
const convert = () => new Promise((resolve, reject) => convertOldData(err => (err ? reject(err) : resolve())))

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const C = 'c'.repeat(32)

test('lists, name texts, HTML prefixes and minutes are converted once', async () => {
  db.sortedSetAdd('mi:servers', 1, '0')
  db.store.set('mi:server:0:pings', ['1500000000000'])
  db.set('mi:name:Notch', A)
  db.set('mi:name:pocket:Steve', B)
  db.setObject('mi:name:jeb_', { uuid: B })
  db.setObject(`yuuid:${A}`, { name: 'Notch', playtime: 90, prefix: '<span style="color:#FF5555;">[R&amp;D]</span> ' })
  // Playtimes of a later version are milliseconds already.
  db.setObject(`yuuid:${B}`, { name: 'jeb_', playtime: 7200000, prefix: '&c[Admin]' })
  db.sortedSetAdd('yuuid:playtime', 90, A); db.sortedSetAdd('yuuid:playtime', 30, B); db.sortedSetAdd('yuuid:playtime', 0, C)
  db.sortedSetAdd('mi:server:0:players:playtime', 60000, A)
  await h.tick()

  await convert()
  assert(!db.store.has('mi:server:0:pings'))
  assert(!db.store.has('mi:name:Notch'))
  assert.strictEqual(await db.get('mi:name:pocket:Steve'), B)
  assert.deepStrictEqual(await db.getObject('mi:name:jeb_'), { uuid: B })
  assert.deepStrictEqual(await db.getObject(`yuuid:${A}`), { name: 'Notch', playtime: 90 * 60000, prefix: '[R&D] ' })
  assert.deepStrictEqual(await db.getObject(`yuuid:${B}`), { name: 'jeb_', playtime: 7200000, prefix: '&c[Admin]' })
  assert.deepStrictEqual([...db.store.get('mi:server:0:players:playtime')], [[A, 91 * 60000]])

  db.sortedSetAdd('mi:server:0:pings', 1, '1')
  db.set('mi:name:Notch', A)
  await convert()
  assert(db.store.has('mi:name:Notch') && db.store.has('mi:server:0:pings'))
})

test('the avatar size of a version that kept it beside the other settings is taken over', async () => {
  await db.setObject('settings:minecraft-integration', { _: JSON.stringify({ avatarSize: '64', avatarCDN: 'minotar' }) })
  await Config.loadSettings()
  assert.strictEqual(Config.settings.get('avatarSize'), '64')

  await db.setObject('settings:minecraft-integration', { _: JSON.stringify({ avatarSize: '64', avatarVariables: { size: '48', style: 'helm' } }) })
  await Config.loadSettings()
  assert.deepStrictEqual([Config.settings.get('avatarSize'), Config.settings.get('avatarStyle')], ['48', 'helm'])
})
