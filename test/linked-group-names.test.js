// Which ranks get a forum group, and groups made by servers that link the
// same rank at once. A ban, which takes a user out of all groups.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted, logs, stubs } = h
const groups = new Map()
let hooks = {}
let created = 0
// Called after a group was made.
let made = null
const member = (name, uid) => groups.has(name) && groups.get(name).members.has(String(uid))
const add = (name, ...uids) => groups.set(name, { data: {}, members: new Set(uids.map(String)) })
stubs['./src/slugify'] = name => String(name).toLowerCase()
stubs['./src/privileges'] = { admin: { can: async (privilege, uid) => uid === 1 } }
stubs['./src/groups'] = {
  systemGroups: ['registered-users', 'banned-users', 'administrators'],
  ephemeralGroups: ['guests'],
  isPrivilegeGroup: name => /^cid:/.test(name),
  exists: async name => groups.has(name),
  getGroupData: async name => (groups.has(name) ? { name, ...groups.get(name).data } : null),
  getGroupNameByGroupSlug: async slug => [...groups.keys()].find(name => name.toLowerCase() === slug) || null,
  create: async data => {
    created++
    await h.tick(5)
    if (groups.has(data.name)) throw new Error('[[error:group-already-exists]]')
    groups.set(data.name, { data: { ...data }, members: new Set() })
    if (made) await made(data.name)
  },
  update: async (name, values) => { Object.assign(groups.get(name).data, values) },
  isMemberOfGroups: async (uid, names) => names.map(name => member(name, uid)),
  isMember: async (uid, name) => member(name, uid),
  // As NodeBB does: one hook for all the groups.
  join: async (names, uid) => {
    names = [].concat(names).filter(name => !member(name, uid))
    names.forEach(name => groups.get(name).members.add(String(uid)))
    if (names.length) hooks.join({ groupNames: names, uid, caller: { uid: 1 } })
  },
  leave: async (names, uid) => {
    names = [].concat(names).filter(name => member(name, uid))
    names.forEach(name => groups.get(name).members.delete(String(uid)))
    if (names.length) hooks.leave({ groupNames: names, uid, caller: { uid: 1 } })
  },
}
const Groups = stubs['./src/groups']
const LG = h.load('lib/linked-groups')
hooks = { join: LG.onGroupJoin, leave: LG.onGroupLeave }

const A = 'a'.repeat(32)
const link = (sid, ...ranks) => h.call(LG.writeLinkedRanks, { sid, ranks: ranks.map(name => ({ name })) })
const linkedBy = sid => db.getSortedSetRange(`mi:server:${sid}:linked-ranks`, 0, -1)

test.before(async () => {
  for (const sid of ['0', '1']) {
    db.sortedSetAdd('mi:servers', Number(sid), sid)
    db.setObject(`mi:server:${sid}:config`, { name: sid, APIKey: `key${sid}` })
  }
  db.sortedSetAdd('uid:5:yuuids', 1, A); db.sortedSetAdd(`yuuid:${A}:uids`, 1, '5')
  db.setObject(`yuuid:${A}`, { name: 'Alice' })
  add('registered-users', 5); add('banned-users'); add('123')
  h.settings.linkableGroups = '123'
})

test('names that can not be a group of their own get none', async () => {
  await link('0', 'VIP', '123', '456', ' 7 ', '__proto__', 'constructor', 'valueOf', 'Spiders', 'fediverse', 'Administrators', 'rank 1')

  assert.deepStrictEqual((await linkedBy('0')).sort(), ['rank 1', 'vip'])
  assert.deepStrictEqual([...groups.keys()].sort(), ['123', 'VIP', 'banned-users', 'rank 1', 'registered-users'])
  assert.strictEqual(groups.get('123').data.private, undefined)
  assert(logs.some(([level, text]) => level === 'warn' && text.includes('Rank "456" was not linked')))
})

test('servers that link the same new rank at once share its group', async () => {
  created = 0
  await Promise.all([link('0', 'vip', 'Builder'), link('1', 'vip', 'Builder')])

  assert.strictEqual(created, 1)
  assert.deepStrictEqual(await linkedBy('0'), ['vip', 'builder'])
  assert.deepStrictEqual(await linkedBy('1'), ['vip', 'builder'])
})

test('a group whose link was not stored before the forum stopped is linked the next time', async () => {
  // The next write is the link.
  const { setObjectField } = db
  made = () => { db.setObjectField = (key, field, value, next) => next(new Error('stopped')) }
  await link('0', 'vip', 'Donor')
  made = null
  db.setObjectField = setObjectField
  assert(!(await linkedBy('0')).includes('donor'))

  await link('0', 'vip', 'Donor')
  assert.deepStrictEqual((await linkedBy('0')).sort(), ['donor', 'vip'])
  assert.deepStrictEqual(await h.call(LG.getRefusedGroups), [])
})

test('a group another process made meanwhile is linked, one a user made is not', async () => {
  // As when another process was first: its group is there, and create fails.
  made = () => { throw new Error('[[error:group-already-exists]]') }
  await link('0', 'vip', 'donor', 'Helper')
  assert((await linkedBy('0')).includes('helper'))

  made = name => { groups.get(name).data.description = 'My own group'; throw new Error('[[error:group-already-exists]]') }
  await link('0', 'vip', 'donor', 'Artist')
  made = null
  assert(!(await linkedBy('0')).includes('artist'))
  await link('0', 'vip', 'donor', 'Artist')
  assert(!(await linkedBy('0')).includes('artist'))

  groups.delete('Artist'); groups.delete('Helper')
  await h.tick()
})

test('a rank whose name is the group of another rank does not take it', async () => {
  // The group made for Donor is renamed to a name a rank has too.
  groups.set('Patron', groups.get('Donor')); groups.delete('Donor')
  await LG.onGroupRename({ old: 'Donor', new: 'Patron' })

  await link('0', 'vip', 'donor', 'patron')
  assert.deepStrictEqual((await linkedBy('0')).sort(), ['donor', 'vip'])
  assert(logs.some(([level, text]) => level === 'warn' && text.includes('Rank "patron" was not linked: the forum group Patron is the one of rank "donor"')))

  groups.set('Donor', groups.get('Patron')); groups.delete('Patron')
  await LG.onGroupRename({ old: 'Patron', new: 'Donor' })
})

test('a rank renamed to the name its group was given keeps the group', async () => {
  await link('0', 'vip', 'donor', 'Mason'); await link('1', 'vip', 'builder', 'Mason')
  groups.set('Architect', groups.get('Mason')); groups.delete('Mason')
  await LG.onGroupRename({ old: 'Mason', new: 'Architect' })

  // Renamed on one server only: the other still has the group's rank.
  await link('0', 'vip', 'donor', 'Architect')
  assert.deepStrictEqual((await linkedBy('0')).sort(), ['donor', 'vip'])
  assert.strictEqual(await db.getObjectField('mi:linked-groups', 'mason'), 'Architect')

  await link('1', 'vip', 'builder', 'Architect')
  assert.deepStrictEqual((await linkedBy('1')).sort(), ['architect', 'builder', 'vip'])
  await link('0', 'vip', 'donor', 'Architect')
  assert.deepStrictEqual((await linkedBy('0')).sort(), ['architect', 'donor', 'vip'])
  assert(!await db.getObjectField('mi:linked-groups', 'mason'))
  assert.strictEqual(await db.getObjectField('mi:linked-groups:by-group', 'Architect'), 'architect')

  await link('0', 'vip', 'donor'); await link('1', 'vip', 'builder')
  groups.delete('Architect'); await LG.onGroupsDestroy({ groups: [{ name: 'Architect' }] })
})

test('two ranks never share a group an admin listed', async () => {
  // Both names have the same slug on the forum.
  const { getGroupNameByGroupSlug } = Groups
  Groups.getGroupNameByGroupSlug = async slug => [...groups.keys()].find(name => name.toLowerCase().replace(/ /g, '-') === slug.replace(/ /g, '-')) || null
  add('Gold Tier'); h.settings.linkableGroups = '123\nGold Tier'

  await link('0', 'vip', 'donor', 'gold tier', 'gold-tier')
  assert.deepStrictEqual((await linkedBy('0')).sort(), ['donor', 'gold tier', 'vip'])
  // From before this was refused.
  db.setObjectField('mi:linked-groups', 'gold-tier', 'Gold Tier')
  await link('0', 'vip', 'donor', 'gold-tier', 'gold tier')
  assert.deepStrictEqual((await linkedBy('0')).sort(), ['donor', 'gold tier', 'vip'])
  assert(!await db.getObjectField('mi:linked-groups', 'gold-tier'))

  Groups.getGroupNameByGroupSlug = getGroupNameByGroupSlug
  await link('0', 'vip', 'donor')
  groups.delete('Gold Tier'); await LG.onGroupsDestroy({ groups: [{ name: 'Gold Tier' }] })
})

test('a group with a $ in its name keeps its link after a rename', async () => {
  groups.set('$Donors$', groups.get('Donor')); groups.delete('Donor')
  await LG.onGroupRename({ old: 'Donor', new: '$Donors$' })

  // MongoDB has no fields of such a name.
  for (const key of ['mi:linked-groups:by-group', 'mi:linked-groups:created']) assert(!Object.keys(db.store.get(key)).some(field => field.includes('$')), key)
  await link('0', 'vip', 'Donor')
  assert.deepStrictEqual((await linkedBy('0')).sort(), ['donor', 'vip'])
  assert(!groups.has('Donor'))
})

test('a ban and its end do not change the player\'s ranks', async () => {
  await link('0', 'vip', 'donor')
  await h.call(LG.writePlayerRanks, { sid: '0', id: A, ranks: ['vip'] })
  assert(member('VIP', 5))
  await h.tick()
  emitted.length = 0

  // As NodeBB 4.17 bans: out of every group, then into the banned users.
  await Groups.leave(['VIP', 'registered-users'], 5)
  await Groups.join('banned-users', 5)
  await h.tick()

  // The server sends the player's ranks again, now with another.
  await h.call(LG.writePlayerRanks, { sid: '0', id: A, ranks: ['vip', 'donor'] })
  assert(!member('VIP', 5) && !member('$Donors$', 5))

  // The end of the ban puts the user back while they still count as banned.
  await Groups.join(['VIP', 'registered-users'], 5)
  await Groups.leave('banned-users', 5)
  await h.tick(100)

  assert.deepStrictEqual(emitted.filter(e => e.ev === 'eventSetRank'), [])
  assert(member('VIP', 5) && member('$Donors$', 5))
})

test('the global moderators\' group is never linked, by the name of any NodeBB version', async () => {
  h.settings.linkableGroups = 'Global Moderators\nglobal-moderators'
  await h.call(LG.writeLinkedRanks, { sid: '0', ranks: ['Global Moderators', 'global-moderators', 'GLOBAL-Moderators'].map(name => ({ name })) })

  assert.deepStrictEqual(await db.getSortedSetRange('mi:server:0:linked-ranks', 0, -1), [])
  assert(![...groups.keys()].some(name => /global/i.test(name)))
})
