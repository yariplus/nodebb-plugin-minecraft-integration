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

test('a forum stopped at any moment of the conversion of playtimes ends with the same ones', async () => {
  const D = 'd'.repeat(32)
  const setUp = async () => {
    db.store.clear()
    db.sortedSetAdd('mi:servers', 1, '0')
    db.setObject(`yuuid:${A}`, { name: 'Notch', playtime: 90 }); db.setObject(`yuuid:${D}`, { name: 'Dinner', playtime: 30 })
    db.sortedSetAdd('yuuid:playtime', 90, A); db.sortedSetAdd('yuuid:playtime', 30, D)
    db.sortedSetAdd('mi:server:0:players:playtime', 60000, A)
    await h.tick()
  }
  const playtimes = async () => ({
    players: (await db.getObjects([`yuuid:${A}`, `yuuid:${D}`])).map(player => player.playtime),
    server: await db.sortedSetScores('mi:server:0:players:playtime', [A, D]),
  })

  // Fails each write from the given one on, as a stopped forum makes none.
  const writes = ['set', 'delete', 'setObjectField', 'sortedSetAdd', 'sortedSetRemove']
  const originals = Object.fromEntries(writes.map(name => [name, db[name]]))
  const stopAt = count => {
    writes.forEach(name => { db[name] = (...args) => (count-- > 0 ? originals[name](...args) : Promise.reject(new Error('stopped'))) })
  }

  let stops = 0
  for (let finished = false; !finished; stops++) {
    await setUp()
    stopAt(stops)
    finished = await convert().then(() => true, err => { assert.strictEqual(err.message, 'stopped') })
    Object.assign(db, originals)

    await convert()
    assert.deepStrictEqual(await playtimes(), { players: [90 * 60000, 30 * 60000], server: [91 * 60000, 30 * 60000] }, `stopped at write ${stops}`)
    assert(!db.store.has('mi:cleanup:playtimes') && !(await db.sortedSetCard('yuuid:playtime')))
  }
  assert(stops > 6)
})

test('playtimes left over from a conversion that failed do not replace those of players who played on', async () => {
  db.store.clear()
  db.sortedSetAdd('mi:servers', 1, '0')
  db.setObject(`yuuid:${A}`, { name: 'Notch', playtime: 90 }); db.setObject(`yuuid:${B}`, { name: 'jeb_', playtime: 30 }); db.setObject(`yuuid:${C}`, { name: 'Grumm', playtime: 10 })
  db.sortedSetAdd('yuuid:playtime', 90, A); db.sortedSetAdd('yuuid:playtime', 30, B); db.sortedSetAdd('yuuid:playtime', 10, C)
  await h.tick()

  const { sortedSetRemove } = db
  db.sortedSetRemove = () => Promise.reject(new Error('The database is away.'))
  await assert.rejects(convert(), /away/)
  db.sortedSetRemove = sortedSetRemove

  // The forum runs on. One player plays, and another is deleted in the ACP.
  await db.setObjectField(`yuuid:${A}`, 'playtime', 95 * 60000)
  await db.sortedSetAdd('mi:server:0:players:playtime', 95 * 60000, A)
  await db.delete(`yuuid:${C}`)

  await convert()
  assert.strictEqual(await db.getObjectField(`yuuid:${A}`, 'playtime'), 95 * 60000)
  assert.strictEqual(await db.getObjectField(`yuuid:${B}`, 'playtime'), 30 * 60000)
  assert(!db.store.has(`yuuid:${C}`))
  assert.deepStrictEqual([...db.store.get('mi:server:0:players:playtime')].sort(), [[A, 95 * 60000], [B, 30 * 60000]])
})

test('the avatar size of a version that kept it beside the other settings is taken over', async () => {
  await db.setObject('settings:minecraft-integration', { _: JSON.stringify({ avatarSize: '64', avatarCDN: 'minotar' }) })
  await Config.loadSettings()
  assert.strictEqual(Config.settings.get('avatarSize'), '64')

  await db.setObject('settings:minecraft-integration', { _: JSON.stringify({ avatarSize: '64', avatarVariables: { size: '48', style: 'helm' } }) })
  await Config.loadSettings()
  assert.deepStrictEqual([Config.settings.get('avatarSize'), Config.settings.get('avatarStyle')], ['48', 'helm'])
})
