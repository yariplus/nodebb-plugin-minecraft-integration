// Linked groups that are renamed or updated on the forum, and quick changes
// of one player's ranks.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')({ realSettings: true })

const { db, stubs } = h
const groups = new Map()
const dropped = []
let slow = null
stubs['./src/cache'] = { del: key => dropped.push(key) }
stubs['./src/slugify'] = name => String(name).toLowerCase()
stubs['./src/groups'] = {
  systemGroups: [],
  ephemeralGroups: [],
  isPrivilegeGroup: name => /^cid:/.test(name),
  exists: async name => groups.has(name),
  getGroupData: async name => (groups.has(name) ? { name, ...groups.get(name).data } : null),
  getGroupNameByGroupSlug: async slug => [...groups.keys()].find(name => name.toLowerCase() === slug) || null,
  create: async data => { groups.set(data.name, { data: { ...data }, members: new Set() }) },
  // As NodeBB 4.14 does: what is left out is reset.
  update: async (name, values) => {
    Object.assign(groups.get(name).data, { ...values, description: values.description || '', icon: values.icon || '', labelColor: values.labelColor || '#000000', textColor: values.textColor || '#ffffff' })
  },
  isMemberOfGroups: async (member, names) => names.map(() => false),
  isMember: async (uid, name) => {
    const is = groups.has(name) && groups.get(name).members.has(String(uid))
    if (slow) await slow()
    return is
  },
  join: async (name, uid) => { groups.get(name).members.add(String(uid)) },
  leave: async (name, uid) => { groups.get(name).members.delete(String(uid)) },
}
const Config = h.load('lib/config')
const LG = h.load('lib/linked-groups')
const A = 'a'.repeat(32)

const link = (...ranks) => h.call(LG.writeLinkedRanks, { sid: '0', ranks: ranks.map(rank => (typeof rank === 'string' ? { name: rank } : rank)) })
const linkOf = rank => db.getObjectField('mi:linked-groups', rank)
async function rename (old, name) {
  groups.set(name, groups.get(old)); groups.delete(old)
  await LG.onGroupRename({ old, new: name })
}

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0')
  db.setObject('mi:server:0:config', { name: 'A' })
  db.sortedSetAdd('uid:5:yuuids', 1, A); db.sortedSetAdd(`yuuid:${A}:uids`, 1, '5')
  groups.set('Donors', { data: { description: 'd', icon: 'fa-star', labelColor: '#123456', textColor: '#abcdef' }, members: new Set() })
  groups.set('Regulars', { data: {}, members: new Set() })
  await Config.saveFields({ linkableGroups: 'Other\nDonors' })
})

test('linking a group keeps its colours', async () => {
  await link('donors')
  assert.strictEqual(await linkOf('donors'), 'Donors')
  const { description, icon, labelColor, textColor } = groups.get('Donors').data
  assert.deepStrictEqual([description, icon, labelColor, textColor], ['d', 'fa-star', '#123456', '#abcdef'])
})

test('a group made here keeps its colours when its prefix has none any more', async () => {
  await link('donors', { name: 'VIP', prefix: '&6[VIP]' })
  assert.strictEqual(groups.get('VIP').data.labelColor, '#ffaa00')
  await link('donors', { name: 'VIP', prefix: '[V]' })
  assert.deepStrictEqual([groups.get('VIP').data.userTitle, groups.get('VIP').data.labelColor, groups.get('VIP').data.textColor], ['V', '#ffaa00', '#000000'])
})

test('a renamed group stays one the servers may link', async () => {
  await rename('Donors', 'Supporters')
  assert.deepStrictEqual(Config.getLinkableGroups(), ['Other', 'Supporters'])
  assert.strictEqual((await Config.getFields()).linkableGroups, 'Other\nSupporters')

  // The next time the server starts, it is still linked.
  await link('donors', 'vip')
  assert.strictEqual(await linkOf('donors'), 'Supporters')
  assert.deepStrictEqual(await db.getObject('mi:linked-groups:by-group'), { Supporters: 'donors', VIP: 'vip' })

  // One made here is still known as such.
  await rename('VIP', 'Very Important')
  assert.strictEqual(String((await db.getObject('mi:linked-groups:created'))['Very Important']), '1')
  assert.strictEqual((await db.getObject('mi:linked-groups:created')).VIP, undefined)
})

test('the forum\'s list of group names is read again after a rename', () => {
  assert(dropped.includes('zset:groups:createtime'))
})

test('a group a server asked for is listed under its new name', async () => {
  await link('donors', 'vip', 'regulars')
  assert.deepStrictEqual(await h.call(LG.getRefusedGroups, {}), ['Regulars'])
  await rename('Regulars', 'Members')
  assert.deepStrictEqual(await h.call(LG.getRefusedGroups, {}), ['Members'])
})

test('the last of two quick rank changes is the one that counts', async () => {
  const ranks = (...ranks) => h.call(LG.writePlayerRanks, { sid: '0', id: A.toUpperCase(), ranks })
  await ranks()
  const supporters = groups.get('Supporters').members

  // The first change is still being applied when the second comes.
  slow = () => h.tick(20)
  const first = ranks()
  await h.tick(5)
  await Promise.all([first, ranks('Donors')])
  assert(supporters.has('5'))

  const second = ranks('Donors')
  await h.tick(5)
  await Promise.all([second, ranks()])
  slow = null
  assert(!supporters.has('5'))
})

test('the ranks a server links are never missing while they are stored again', async () => {
  const seen = []
  const { delete: remove, sortedSetAdd, sortedSetRemove } = db
  const watch = fn => (key, ...args) => {
    const result = fn(key, ...args)
    if (key === 'mi:server:0:linked-ranks') seen.push([...(db.store.get(key) || new Map()).keys()])
    return result
  }
  db.delete = watch(remove); db.sortedSetAdd = watch(sortedSetAdd); db.sortedSetRemove = watch(sortedSetRemove)
  await link('donors')
  Object.assign(db, { delete: remove, sortedSetAdd, sortedSetRemove })

  assert(seen.length && seen.every(ranks => ranks.includes('donors')))
  assert.deepStrictEqual(await db.getSortedSetRange('mi:server:0:linked-ranks', 0, -1), ['donors'])
})
