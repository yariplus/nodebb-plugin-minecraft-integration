// The Trusted switch of a server and what links accounts: only a trusted
// server can use "/link" and linked groups.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted, stubs } = h

// Forum groups, in memory.
const groups = new Map()
let caller = { uid: 1 }
const membersOf = name => (groups.has(name) ? groups.get(name).members : new Set())
const change = async (name, uid, member) => {
  membersOf(name)[member ? 'add' : 'delete'](String(uid))
  await LG[member ? 'onGroupJoin' : 'onGroupLeave']({ groupNames: [name], uid, caller })
}
const Groups = stubs['./src/groups'] = {
  systemGroups: ['registered-users', 'administrators'],
  isPrivilegeGroup: () => false,
  exists: async name => groups.has(name),
  getGroupData: async name => (groups.has(name) ? { name, ...groups.get(name).data } : null),
  getGroupNameByGroupSlug: async slug => [...groups.keys()].find(name => name.toLowerCase() === slug) || null,
  create: async data => { groups.set(data.name, { data: { ...data }, members: new Set() }) },
  update: async (name, values) => { Object.assign(groups.get(name).data, values) },
  isMemberOfGroups: async (uid, names) => names.map(name => membersOf(name).has(String(uid))),
  isMember: async (uid, name) => membersOf(name).has(String(uid)),
  isMembers: async (uids, name) => uids.map(uid => membersOf(name).has(String(uid))),
  getMembers: async name => [...membersOf(name)],
  join: (name, uid) => change(name, uid, true),
  leave: (name, uid) => change(name, uid, false),
}
stubs['./src/privileges'] = { admin: { can: async (privilege, uid) => uid === 1 } }
stubs['./src/slugify'] = name => String(name).toLowerCase()
stubs['./src/controllers/helpers'] = {}
stubs['./src/user'] = {
  exists: async () => true,
  getUsersFields: async uids => uids.map(uid => ({ uid, username: `user${uid}` })),
  getUserFields: async uid => ({ uid, username: `user${uid}` }),
  getUserField: async uid => `user${uid}`,
}

const LG = h.load('lib/linked-groups')
const { keygen, link, confirmLink } = h.load('lib/controllers/controllers-integration')
const { writeRanksWithMembers } = h.load('lib/controllers/controllers-ranks')
const { setServerConfig } = h.load('lib/controllers/controllers-admin')
const { serverRoom } = h.load('lib/middleware')

const HOME = '0'
const OTHER = '1'
// Each linked to a forum user: Alice to uid 5, Mallory to uid 6.
const ALICE = { id: 'a'.repeat(32), name: 'Alice' }
const MALLORY = { id: 'b'.repeat(32), name: 'Mallory' }

const NO_LINK = "This server can't link players to the forum. Use /link on another server, or ask a forum admin."
const NO_GROUPS = "This server isn't trusted on the forum, so its groups aren't linked."

const room = sid => serverRoom(sid, `key${sid}`)
const setTrusted = (sid, trusted) => db.setObjectField(`mi:server:${sid}:config`, 'trusted', trusted)
// As the ACP saves it.
const turn = (sid, trusted) => h.call(setServerConfig, { sid, config: { name: `Server ${sid}`, APIKey: `key${sid}`, trusted } })
const linkRanks = (sid, ...names) => h.call(LG.writeLinkedRanks, { sid, ranks: names.map(name => ({ name })) })
const sendRanks = (sid, player, ...ranks) => h.call(LG.writePlayerRanks, { sid, ...player, ranks })
const syncGroups = (sid, name, ...members) => h.call(writeRanksWithMembers, { sid, ranks: [{ name, linked: true, members }] })
const forumMembers = (sid, player) => h.call(LG.readForumRankMembers, { sid, ...(player && { id: player.id }) })
const members = name => [...membersOf(name)].sort()
const linkedRanks = sid => db.getSortedSetRange(`mi:server:${sid}:linked-ranks`, 0, -1)
const storedRanks = async player => (await db.getObject(`mi:yuuid:${player.id}:ranks`)) || {}
const asked = () => emitted.filter(e => e.ev === 'eventSetRank').map(e => [e.room, e.d.name, e.d.rank, e.d.member])
const until = async check => { for (let i = 0; i < 100 && !await check(); i++) await h.tick(10) }

const linkPlayer = async ({ id, name }, uid) => {
  await db.sortedSetAdd(`uid:${uid}:yuuids`, 1, id)
  await db.sortedSetAdd(`yuuid:${id}:uids`, 1, String(uid))
  await db.sortedSetAdd('yuuid:linked', 1, id)
  await db.sortedSetAdd('mi:uid:linked', 1, String(uid))
  await db.setObject(`yuuid:${id}`, { id, name })
}

test.beforeEach(async () => {
  await h.tick()
  db.store.clear()
  groups.clear()
  caller = { uid: 1 }
  for (const sid of [HOME, OTHER]) {
    await db.sortedSetAdd('mi:servers', Number(sid), sid)
    await db.setObject(`mi:server:${sid}:config`, { name: `Server ${sid}`, APIKey: `key${sid}` })
  }
  await linkPlayer(ALICE, 5)
  await linkPlayer(MALLORY, 6)
  emitted.length = 0
})

test('an untrusted server does not get its players into the group of a rank another server links', async () => {
  // A private group of the forum's staff, linked by the trusted server.
  h.settings.linkableGroups = 'Staff'
  groups.set('Staff', { data: { private: 1 }, members: new Set() })
  await linkRanks(HOME, 'Staff')
  await sendRanks(HOME, ALICE, 'staff')
  await setTrusted(OTHER, 0)

  await assert.rejects(linkRanks(OTHER, 'Staff'), { message: NO_GROUPS })
  await sendRanks(OTHER, MALLORY, 'staff')
  await syncGroups(OTHER, 'Staff', MALLORY)
  await LG.syncUser(6)

  assert.deepStrictEqual(members('Staff'), ['5'])
  assert.deepStrictEqual(await storedRanks(MALLORY), {})
  assert.deepStrictEqual((await forumMembers(HOME)).ranks, [{ name: 'staff', members: [ALICE] }])
  assert.deepStrictEqual((await forumMembers(HOME, MALLORY)).ranks, [{ name: 'staff', members: [] }])
  assert.deepStrictEqual(asked(), [])
})

test('an untrusted server links, makes and lists no group, and is told of no members', async () => {
  groups.set('Mods', { data: {}, members: new Set(['5']) })
  await setTrusted(OTHER, '0')

  await assert.rejects(linkRanks(OTHER, 'VIP', 'Mods'), { message: NO_GROUPS })
  await syncGroups(OTHER, 'VIP', MALLORY)

  assert.deepStrictEqual([...groups.keys()], ['Mods'])
  assert.deepStrictEqual(await linkedRanks(OTHER), [])
  assert.deepStrictEqual(await db.getSortedSetRange('mi:linked-groups:refused', 0, -1), [])
  assert.deepStrictEqual(await forumMembers(OTHER), { ranks: [] })
  assert.deepStrictEqual(await forumMembers(OTHER, ALICE), { ranks: [] })
  // The page of its ranks is still updated.
  assert.deepStrictEqual(await db.getSortedSetRange(`mi:server:${OTHER}:rank:VIP:members`, 0, -1), [`${MALLORY.id}:Mallory`])
})

test('ranks stored while a server was trusted do not count once it is not', async () => {
  await linkRanks(HOME, 'VIP')
  await linkRanks(OTHER, 'VIP', 'Own')
  await sendRanks(OTHER, MALLORY, 'vip', 'own')
  assert.deepStrictEqual([members('VIP'), members('Own')], [['6'], ['6']])

  // Without the clean-up of a save in the ACP.
  await setTrusted(OTHER, 0)
  assert.deepStrictEqual(await forumMembers(OTHER), { ranks: [] })
  await LG.syncUser(6)
  // Nobody trusted links Own, so it is left as it is.
  assert.deepStrictEqual([members('VIP'), members('Own')], [[], ['6']])
})

test('a group held by a rank only an untrusted server links is free for a trusted one', async () => {
  await linkRanks(OTHER, 'VIP')
  // Renamed on the forum, so that another rank has its name.
  groups.set('Donor', groups.get('VIP')); groups.delete('VIP')
  await LG.onGroupRename({ old: 'VIP', new: 'Donor' })
  await linkRanks(HOME, 'Donor')
  assert.deepStrictEqual(await linkedRanks(HOME), [])

  await setTrusted(OTHER, 0)
  await linkRanks(HOME, 'Donor')
  assert.deepStrictEqual(await linkedRanks(HOME), ['donor'])
})

test('an untrusted server is sent no rank changes', async () => {
  await linkRanks(HOME, 'VIP')
  await linkRanks(OTHER, 'VIP')
  // Given by the forum, on both servers.
  await Groups.join('VIP', 5)
  await until(() => asked().length === 2)
  assert.deepStrictEqual(asked().map(([to]) => to).sort(), [room(HOME), room(OTHER)].sort())

  await setTrusted(OTHER, 0)
  emitted.length = 0
  await Groups.leave('VIP', 5)
  await Groups.join('VIP', 5)
  await LG.onLink(ALICE.id, 5)
  await db.sortedSetRemove(`uid:5:yuuids`, ALICE.id)
  await db.sortedSetRemove(`yuuid:${ALICE.id}:uids`, '5')
  await LG.onUnlink(ALICE.id, 5)
  await h.tick()

  assert.deepStrictEqual(asked(), [false, true, true, false].map(member => [room(HOME), 'Alice', 'vip', member]))
})

test('turning Trusted off takes users out of the groups only that server gave them', async () => {
  await linkRanks(HOME, 'VIP')
  await linkRanks(OTHER, 'VIP')
  await sendRanks(HOME, ALICE, 'vip')
  await sendRanks(OTHER, ALICE, 'vip')
  await sendRanks(OTHER, MALLORY, 'vip')
  const unlinked = { id: 'c'.repeat(32), name: 'Carol' }
  await db.setObject(`mi:yuuid:${unlinked.id}:ranks`, { [OTHER]: '["vip"]' })
  assert.deepStrictEqual(members('VIP'), ['5', '6'])

  await turn(OTHER, 0)
  await until(async () => !(OTHER in await storedRanks(unlinked)))
  assert.deepStrictEqual(members('VIP'), ['5'])

  // Turned on again, its ranks count once it sends them, not before.
  await turn(OTHER, 1)
  assert.deepStrictEqual(await linkedRanks(OTHER), [])
  await linkRanks(OTHER, 'VIP')
  await LG.syncUser(6)
  assert.deepStrictEqual(members('VIP'), ['5'])
  await sendRanks(OTHER, MALLORY, 'vip')
  assert.deepStrictEqual(members('VIP'), ['5', '6'])
})

test('a save is not held up or failed by what follows it', async () => {
  await linkRanks(OTHER, 'VIP')
  const { scan } = db
  let scanned = 0
  db.scan = async () => { scanned++; throw new Error('no database') }
  try {
    assert.strictEqual((await turn(OTHER, 0)).config.trusted, 0)
    await until(() => h.logs.some(([level, text]) => level === 'error' && /no longer trusted/.test(text)))
    // Only when the switch is turned off.
    await turn(OTHER, 0)
    await turn(HOME, 1)
    await h.tick()
    assert.strictEqual(scanned, 1)
  } finally {
    db.scan = scan
  }
})

test('a sync that runs when Trusted is turned off stops, and what it stored is forgotten', async () => {
  await linkRanks(HOME, 'VIP')
  const { sortedSetScore } = db
  let turned
  // The switch goes off as the first player's list is applied.
  db.sortedSetScore = (...args) => {
    if (!turned && args[0] === `mi:server:${OTHER}:rank-changes`) turned = turn(OTHER, 0)
    return sortedSetScore(...args)
  }
  await syncGroups(OTHER, 'VIP', ALICE, MALLORY)
  db.sortedSetScore = sortedSetScore
  assert(turned)
  await turned
  await until(async () => !(OTHER in await storedRanks(ALICE)) && !(OTHER in await storedRanks(MALLORY)))

  assert.deepStrictEqual(members('VIP'), [])
  assert.deepStrictEqual(await linkedRanks(OTHER), [])
  assert.deepStrictEqual([await storedRanks(ALICE), await storedRanks(MALLORY)], [{}, {}])
})

test('at the start, what a server that is not trusted linked before is forgotten', async () => {
  await linkRanks(HOME, 'VIP')
  await linkRanks(OTHER, 'VIP')
  await sendRanks(HOME, ALICE, 'vip')
  await sendRanks(OTHER, MALLORY, 'vip')
  await setTrusted(OTHER, 0)

  await LG.forgetUntrustedServers()
  assert.deepStrictEqual(members('VIP'), ['5'])
  assert.deepStrictEqual([await linkedRanks(HOME), await linkedRanks(OTHER)], [['vip'], []])
  assert.deepStrictEqual(await storedRanks(ALICE), { [HOME]: '["vip"]' })
})

// What the page of a key shows, and where its Confirm button leads.
const view = (uid, key) => new Promise((resolve, reject) => link({ uid, loggedIn: true, params: { key }, session: {} }, { render: (template, data) => resolve(data) }, reject))
const confirm = (uid, key) => new Promise((resolve, reject) => confirmLink({ uid, loggedIn: true, params: { key }, session: {} }, { redirect: resolve }, reject))
const uidsOf = id => db.getSortedSetRange(`yuuid:${id}:uids`, 0, -1)
const DAVE = { id: 'd'.repeat(32), name: 'Dave' }

test('an untrusted server gets no key, and the player keeps the one of another server', async () => {
  const { key } = await h.call(keygen, { sid: HOME, ...DAVE })
  await setTrusted(OTHER, 0)

  await assert.rejects(h.call(keygen, { sid: OTHER, ...DAVE }), { message: NO_LINK })
  assert.deepStrictEqual([...db.store.keys()].filter(k => /^mi:playerkey:(?!of:)/.test(k)), [`mi:playerkey:${key}`])
  assert.strictEqual((await view(7, key)).player.name, 'Dave')
  assert.match(await confirm(7, key), /\/user\/user7\/minecraft/)
  assert.deepStrictEqual(await uidsOf(DAVE.id), ['7'])
})

test('a key ends when its server is no longer trusted, or deleted', async () => {
  const { key } = await h.call(keygen, { sid: OTHER, ...DAVE })
  assert.strictEqual((await view(7, key)).expired, undefined)

  await setTrusted(OTHER, 0)
  assert.strictEqual((await view(7, key)).expired, true)
  assert.match(await confirm(7, key), /\/m\/link\//)

  await db.sortedSetRemove('mi:servers', OTHER)
  await db.delete(`mi:server:${OTHER}:config`)
  assert.match(await confirm(7, key), /\/m\/link\//)
  assert.deepStrictEqual(await uidsOf(DAVE.id), [])
})

test('a key stored before keys had their server still works', async () => {
  await db.setObject('mi:playerkey:old', { ...DAVE, expires: Date.now() + 60000 })
  assert.match(await confirm(7, 'old'), /\/user\/user7\/minecraft/)
  assert.deepStrictEqual(await uidsOf(DAVE.id), ['7'])
})
