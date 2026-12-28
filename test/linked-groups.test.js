// Linked groups: forum groups kept in step with server ranks (#19 of the Minecraft plugin).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db, emitted, stubs } = h

// Forum groups, in memory.
const groups = new Map()
const joins = []
let hooks = {}
const Groups = {
  systemGroups: ['registered-users', 'administrators', 'Global Moderators'],
  ephemeralGroups: ['guests'],
  isPrivilegeGroup: name => /^cid:\d+:privileges:/.test(name),
  exists: async name => groups.has(name),
  getGroupData: async name => (groups.has(name) ? { name, ...groups.get(name).data } : null),
  getGroupNameByGroupSlug: async slug => [...groups.keys()].find(name => name.toLowerCase() === slug) || null,
  // As NodeBB's, which has no use for the colours it is given.
  create: async ({ labelColor, textColor, ...data }) => { groups.set(data.name, { data: { ...data, labelColor: '#000000', textColor: '#ffffff' }, members: new Set() }) },
  update: async (name, values) => { Object.assign(groups.get(name).data, values) },
  isMemberOfGroups: async (member, names) => names.map(name => groups.has(name) && groups.get(name).members.has(String(member))),
  isMember: async (uid, name) => groups.has(name) && groups.get(name).members.has(String(uid)),
  isMembers: async (uids, name) => uids.map(uid => groups.has(name) && groups.get(name).members.has(String(uid))),
  getMembers: async name => [...(groups.has(name) ? groups.get(name).members : [])],
  // The forum fires its hooks as it changes a group.
  join: async (name, uid) => { groups.get(name).members.add(String(uid)); joins.push(['join', name, uid]); if (hooks.join) await hooks.join({ groupNames: [name], uid, caller }) },
  leave: async (name, uid) => { groups.get(name).members.delete(String(uid)); joins.push(['leave', name, uid]); if (hooks.leave) await hooks.leave({ groupNames: [name], uid, caller }) },
}
stubs['./src/groups'] = Groups
// uid 1 is a forum admin.
stubs['./src/privileges'] = { admin: { can: async (privilege, uid) => privilege === 'admin:groups' && uid === 1 } }
// Who makes the changes below, as NodeBB passes it to the hooks.
let caller = { uid: 1 }
stubs['./src/slugify'] = name => String(name).toLowerCase()

const LG = h.load('lib/linked-groups')
const { serverRoom } = h.load('lib/middleware')
// A server's connections joined its room with its API key.
const room = sid => serverRoom(sid, `key${sid}`)
hooks = { join: LG.onGroupJoin, leave: LG.onGroupLeave }

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const read = (fn, ...args) => new Promise(resolve => fn(...args, (err, value) => resolve(value)))
const members = name => [...(groups.get(name) || { members: [] }).members]
// A sync a minute after what came before it: its list was made since.
const syncLater = async ranks => {
  const key = 'mi:server:0:rank-changes'
  for (const { value, score } of await db.getSortedSetRangeWithScores(key, 0, -1)) await db.sortedSetAdd(key, score - 60000, value)
  await LG.syncRankMembers('0', ranks)
}

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0'); db.sortedSetAdd('mi:servers', 1, '1')
  db.setObject('mi:server:0:config', { name: 'A', APIKey: 'key0' }); db.setObject('mi:server:1:config', { name: 'B', APIKey: 'key1' })
  // uid 5 has players A and B; uid 6 has none.
  db.sortedSetAdd('uid:5:yuuids', 1, A); db.sortedSetAdd('uid:5:yuuids', 2, B)
  db.sortedSetAdd(`yuuid:${A}:uids`, 1, '5'); db.sortedSetAdd(`yuuid:${B}:uids`, 1, '5')
  db.sortedSetAdd('yuuid:linked', 1, A); db.sortedSetAdd('yuuid:linked', 2, B)
  db.sortedSetAdd('mi:uid:linked', 1, '5')
  db.setObject(`yuuid:${A}`, { name: 'Alice' }); db.setObject(`yuuid:${B}`, { name: 'Bob' })
  // An existing forum group, and one that gives forum powers.
  groups.set('Builder', { data: { description: 'Builds', private: 0 }, members: new Set(['6']) })
  // A group an admin made that moderates a category.
  groups.set('Moderators', { data: { description: 'Mods', private: 0 }, members: new Set(['7']) })
  groups.set('Helpers', { data: { private: 0 }, members: new Set() })
  groups.set('cid:1:privileges:groups:moderate', { data: {}, members: new Set(['Moderators']) })
  db.sortedSetAdd('groups:createtime', 1, 'cid:1:privileges:groups:moderate')
  // The groups made on the forum that an admin lets the servers link.
  h.settings.linkableGroups = 'Builder\nhelpers\nModerators\nDonor'
  await h.tick()
})

test('a prefix becomes a badge', () => {
  assert.deepStrictEqual(LG.badge('&c[Admin] ', 'admin'), { userTitle: 'Admin', labelColor: '#ff5555', textColor: '#ffffff' })
  assert.deepStrictEqual(LG.badge('§e§lVIP', 'vip'), { userTitle: 'VIP', labelColor: '#ffff55', textColor: '#000000' })
  assert.deepStrictEqual(LG.badge('', 'vip'), { userTitle: 'vip' })
})

test('linked ranks make groups, link existing ones, and never forum-power groups', async () => {
  await h.call(LG.writeLinkedRanks, { sid: '0', ranks: [{ name: 'VIP', prefix: '&6[VIP]' }, { name: 'builder' }, { name: 'administrators' }, { name: 'bad name!' }] })

  assert(groups.has('VIP'))
  assert.strictEqual(groups.get('VIP').data.userTitle, 'VIP')
  assert.strictEqual(groups.get('VIP').data.labelColor, '#ffaa00')
  assert.strictEqual(groups.get('VIP').data.textColor, '#000000')
  assert.match(groups.get('VIP').data.description, /VIP group/)
  assert.strictEqual(groups.get('VIP').data.private, 1)
  assert.strictEqual(groups.get('VIP').data.disableJoinRequests, 1)
  // The existing group is linked, kept, and closed to join requests.
  assert.strictEqual(groups.get('Builder').data.description, 'Builds')
  assert.strictEqual(groups.get('Builder').data.disableJoinRequests, 1)
  assert(!groups.has('administrators'))
  assert.deepStrictEqual(await read(db.getSortedSetRange, 'mi:server:0:linked-ranks', 0, -1), ['vip', 'builder'])
})

test('a forum group with privileges is never linked, and is unlinked once it gets them', async () => {
  await h.call(LG.writeLinkedRanks, { sid: '0', ranks: [{ name: 'VIP' }, { name: 'builder' }, { name: 'moderators' }, { name: 'helpers' }] })

  assert.strictEqual(groups.get('Moderators').data.private, 0)
  assert.deepStrictEqual(members('Moderators'), ['7'])
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'moderators'), undefined)
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'helpers'), 'Helpers')

  // An admin gives the linked group a privilege.
  groups.get('cid:1:privileges:groups:moderate').members.add('Helpers')
  await h.call(LG.writeLinkedRanks, { sid: '0', ranks: [{ name: 'VIP' }, { name: 'builder' }, { name: 'helpers' }] })
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'helpers'), undefined)
  assert.deepStrictEqual(await read(db.getSortedSetRange, 'mi:server:0:linked-ranks', 0, -1), ['vip', 'builder'])
})

test('a player in a linked rank puts their user in the group, and out again', async () => {
  await h.call(LG.writePlayerRanks, { sid: '0', id: A, name: 'Alice', ranks: ['vip', 'Member'] })
  assert.deepStrictEqual(members('VIP'), ['5'])

  // Their other player keeps them in it.
  await h.call(LG.writePlayerRanks, { sid: '0', id: B, name: 'Bob', ranks: ['VIP'] })
  await h.call(LG.writePlayerRanks, { sid: '0', id: A, name: 'Alice', ranks: [] })
  assert.deepStrictEqual(members('VIP'), ['5'])

  await h.call(LG.writePlayerRanks, { sid: '0', id: B, name: 'Bob', ranks: [] })
  assert.deepStrictEqual(members('VIP'), [])
  // Changes made here are not sent back to the server.
  assert.strictEqual(emitted.filter(e => e.ev === 'eventSetRank').length, 0)
})

test('an admin adding a linked user to a linked group tells the servers that link it', async () => {
  // Server 1 links nothing, so hears nothing.
  emitted.length = 0
  await Groups.join('VIP', 5)
  await h.tick(100)

  const sent = emitted.filter(e => e.ev === 'eventSetRank')
  assert.deepStrictEqual(sent.map(e => [e.room, e.d.name, e.d.rank, e.d.member]).sort(), [
    [room(0), 'Alice', 'vip', true],
    [room(0), 'Bob', 'vip', true],
  ])
  // Still in it while the change is on its way.
  assert.deepStrictEqual(members('VIP'), ['5'])

  emitted.length = 0
  await Groups.leave('VIP', 5)
  await h.tick(100)
  assert.deepStrictEqual(emitted.filter(e => e.ev === 'eventSetRank').map(e => e.d.member), [false, false])
})

test('a group change not made by an admin is not sent to the game, and is undone', async () => {
  for (const who of [{ uid: 6 }, undefined]) {
    caller = who
    emitted.length = 0
    try {
      // The user joins by themselves, or a group owner adds them.
      await Groups.join('VIP', 5)
      await h.tick(100)
    } finally {
      caller = { uid: 1 }
    }
    assert.strictEqual(emitted.filter(e => e.ev === 'eventSetRank').length, 0)
    // No player of theirs has the rank, so they are taken out again.
    assert(!members('VIP').includes('5'))
  }
})

test('a user with no linked player is left in the group an admin gave them', async () => {
  emitted.length = 0
  await Groups.join('VIP', 6)
  await h.tick(100)
  assert(members('VIP').includes('6'))
  assert.strictEqual(emitted.length, 0)
})

test('syncing every member catches up players who are offline', async () => {
  await syncLater([{ name: 'VIP', linked: true, members: [{ id: B, name: 'Bob' }] }, { name: 'Member', members: [{ id: A, name: 'Alice' }] }])
  assert(members('VIP').includes('5'))

  await LG.syncRankMembers('0', [{ name: 'VIP', linked: true, members: [] }])
  assert(!members('VIP').includes('5'))
})

test('a sync keeps Bedrock players whatever their names have', async () => {
  const { writeRanksWithMembers } = h.load('lib/controllers/controllers-ranks')
  const sync = async names => {
    // The player's ranks haven't changed just now.
    await db.delete('mi:server:0:rank-changes')
    await h.call(writeRanksWithMembers, { sid: '0', ranks: [{ name: 'Bedrock', linked: true, members: names.map(name => ({ id: A, name })) }] })
  }

  const before = await db.getSortedSetRange('mi:server:0:linked-ranks', 0, -1)
  for (const name of ['.Gamer_Two', '.Bedrock Two', '.ゲーマー太郎', 'a:b', undefined]) {
    await sync([name])
    assert.deepStrictEqual(members('Bedrock'), ['5'], String(name))
  }

  // Stored without a name that can't be shown.
  assert.deepStrictEqual(await db.getSortedSetRange('mi:server:0:rank:Bedrock:members', 0, -1), [`${A}:`])

  await sync([])
  assert.deepStrictEqual(members('Bedrock'), [])
  await h.call(LG.writeLinkedRanks, { sid: '0', ranks: before.map(name => ({ name })) })
})

test('a rank that changed after the server made its list counts over the list', async () => {
  const vip = members => [{ name: 'VIP', linked: true, members }]

  await h.call(LG.writePlayerRanks, { sid: '0', id: A, name: 'Alice', ranks: ['vip'] })
  await LG.syncRankMembers('0', vip([]))
  assert(members('VIP').includes('5'))

  await h.call(LG.writePlayerRanks, { sid: '0', id: A, name: 'Alice', ranks: [] })
  await LG.syncRankMembers('0', vip([{ id: A, name: 'Alice' }]))
  assert(!members('VIP').includes('5'))

  await syncLater(vip([{ id: A, name: 'Alice' }]))
  assert(members('VIP').includes('5'))
  await syncLater(vip([]))
  assert(!members('VIP').includes('5'))
})

test('a rank made on the server after it connected is linked by a sync', async () => {
  const before = await db.getSortedSetRange('mi:server:0:linked-ranks', 0, -1)
  await LG.syncRankMembers('0', [{ name: 'Newcomer', linked: true, prefix: '&a[New]', members: [{ id: B, name: 'Bob' }] }, { name: 'Unlinked', members: [{ id: B, name: 'Bob' }] }])

  assert(members('Newcomer').includes('5'))
  assert.deepStrictEqual((await db.getSortedSetRange('mi:server:0:linked-ranks', 0, -1)).sort(), [...before, 'newcomer'].sort())
  assert(!groups.has('Unlinked'))

  await h.call(LG.writeLinkedRanks, { sid: '0', ranks: before.map(name => ({ name })) })
})

test('a sync that links a rank offers the server who is in its forum group already', async () => {
  const before = await db.getSortedSetRange('mi:server:0:linked-ranks', 0, -1)
  groups.set('Crew', { data: { private: 0 }, members: new Set(['5', '6']) })
  h.settings.linkableGroups += '\nCrew'
  emitted.length = 0

  // The server didn't know the group, and has only Bob in the rank.
  await LG.syncRankMembers('0', [{ name: 'Crew', linked: true, members: [{ id: B, name: 'Bob' }] }])
  assert.deepStrictEqual(members('Crew').sort(), ['5', '6'])
  assert.deepStrictEqual(emitted.filter(e => e.ev === 'eventSetRank').map(e => e.d), [{ id: A, name: 'Alice', rank: 'crew', member: true }])

  // A list made before the server heard of it takes nobody out. Its next is
  // what counts.
  await LG.syncRankMembers('0', [{ name: 'Crew', linked: true, members: [] }])
  assert.deepStrictEqual(members('Crew').sort(), ['5', '6'])
  await syncLater([{ name: 'Crew', linked: true, members: [] }])
  assert.deepStrictEqual(members('Crew'), ['6'])

  h.settings.linkableGroups = h.settings.linkableGroups.replace('\nCrew', '')
  await db.delete(`mi:yuuid:${A}:granted`)
  await h.call(LG.writeLinkedRanks, { sid: '0', ranks: before.map(name => ({ name })) })
})

test('a sync that links two ranks keeps the members of both, whatever the server answers meanwhile', async () => {
  const before = await db.getSortedSetRange('mi:server:0:linked-ranks', 0, -1)
  const uids = Array.from({ length: 20 }, (x, i) => String(20 + i))
  const idOf = uid => 'c'.repeat(30) + uid
  for (const uid of uids) {
    db.sortedSetAdd(`uid:${uid}:yuuids`, 1, idOf(uid)); db.sortedSetAdd(`yuuid:${idOf(uid)}:uids`, 1, uid)
    db.sortedSetAdd('yuuid:linked', 1, idOf(uid)); db.sortedSetAdd('mi:uid:linked', 1, uid)
    db.setObject(`yuuid:${idOf(uid)}`, { name: `P${uid}` })
  }
  for (const name of ['Crew', 'Team']) groups.set(name, { data: { private: 0 }, members: new Set(uids) })
  h.settings.linkableGroups += '\nCrew\nTeam'
  emitted.length = 0

  // The server puts the players in the rank, and says at once which they have.
  const has = {}
  const answers = []
  let answered = 0
  const asked = () => emitted.filter(e => e.ev === 'eventSetRank')
  const server = setInterval(() => {
    for (const { d } of asked().slice(answered)) {
      // While others are still offered, an admin takes someone out, and
      // renames a group, and someone else unlinks their player.
      if (!answered++) {
        db.sortedSetRemove('uid:38:yuuids', idOf('38')); db.sortedSetRemove(`yuuid:${idOf('38')}:uids`, '38')
        answers.push(Groups.leave('Team', 39), rename('Team', 'The Team'))
      }
      const ranks = has[d.id] = (has[d.id] || []).filter(rank => rank !== d.rank).concat(d.member ? d.rank : [])
      answers.push(h.call(LG.writePlayerRanks, { sid: '0', id: d.id, name: d.name, ranks }))
    }
  }, 0)

  const rename = async (old, name) => {
    groups.set(name, groups.get(old)); groups.delete(old)
    await LG.onGroupRename({ old, new: name })
  }
  const ranks = ['Crew', 'Team'].map(name => ({ name, linked: true, members: [] }))
  const { isMember } = Groups
  // As slow as a database.
  Groups.isMember = async (...args) => { await new Promise(resolve => setImmediate(resolve)); return isMember(...args) }
  await LG.syncRankMembers('0', ranks)
  await h.tick(100)
  clearInterval(server)
  Groups.isMember = isMember
  await Promise.all(answers)

  assert.deepStrictEqual(members('Crew').sort(), uids.filter(uid => uid !== '38'))
  assert.deepStrictEqual(members('The Team').sort(), uids.slice(0, -2))
  assert(!asked().some(e => e.d.id === idOf('39') && e.d.rank === 'team' && e.d.member))
  assert(!asked().some(e => e.d.id === idOf('38')))
  assert.deepStrictEqual(await read(db.getObject, `mi:yuuid:${idOf('38')}:granted`), {})

  h.settings.linkableGroups = h.settings.linkableGroups.replace(/\nCrew\n(The )?Team/, '')
  for (const uid of uids) {
    db.sortedSetRemove('yuuid:linked', idOf(uid)); db.sortedSetRemove('mi:uid:linked', uid)
    for (const key of [`uid:${uid}:yuuids`, `yuuid:${idOf(uid)}:uids`, `yuuid:${idOf(uid)}`, `mi:yuuid:${idOf(uid)}:ranks`, `mi:yuuid:${idOf(uid)}:granted`]) await db.delete(key)
  }
  await h.call(LG.writeLinkedRanks, { sid: '0', ranks: before.map(name => ({ name })) })
  emitted.length = 0
})

test('a rank with too many members to keep them all only adds players', async () => {
  await h.call(LG.writePlayerRanks, { sid: '0', id: A, name: 'Alice', ranks: ['vip'] })
  assert(members('VIP').includes('5'))

  // Alice is not among the members kept.
  await syncLater([{ name: 'VIP', linked: true, truncated: true, members: [] }])
  assert(members('VIP').includes('5'))

  await syncLater([{ name: 'VIP', linked: true, members: [] }])
  assert(!members('VIP').includes('5'))
})

test('unlinking every player takes the user out of linked groups', async () => {
  await h.call(LG.writePlayerRanks, { sid: '0', id: A, name: 'Alice', ranks: ['Builder'] })
  assert(members('Builder').includes('5'))

  db.sortedSetRemove('uid:5:yuuids', A); db.sortedSetRemove('uid:5:yuuids', B)
  await LG.syncUser(5)
  assert(!members('Builder').includes('5'))
  // The member an admin put there stays.
  assert(members('Builder').includes('6'))
})

test('a renamed or deleted group is followed', async () => {
  groups.set('Very Important', groups.get('VIP')); groups.delete('VIP')
  await LG.onGroupRename({ old: 'VIP', new: 'Very Important' })
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'vip'), 'Very Important')

  await LG.onGroupsDestroy({ groups: [{ name: 'Very Important' }] })
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'vip'), undefined)
})

// Back sync (#78 of the Minecraft plugin): servers that take changes from the
// forum ask for, or are offered, the forum's members.
test('back sync: a server reads the linked players in the forum groups of its ranks', async () => {
  db.sortedSetAdd('uid:5:yuuids', 1, A); db.sortedSetAdd('uid:5:yuuids', 2, B)
  groups.set('Donor', { data: {}, members: new Set(['5', '6']) })
  await h.call(LG.writeLinkedRanks, { sid: '1', ranks: [{ name: 'Donor' }, { name: 'Staff' }] })

  const all = await h.call(LG.readForumRankMembers, { sid: '1' })
  assert.deepStrictEqual(all, { ranks: [
    { name: 'donor', members: [{ id: A, name: 'Alice' }, { id: B, name: 'Bob' }] },
    { name: 'staff', members: [] },
  ] })

  // One player, by id with or without dashes.
  const dashed = `${B.slice(0, 8)}-${B.slice(8, 12)}-${B.slice(12, 16)}-${B.slice(16, 20)}-${B.slice(20)}`
  const one = await h.call(LG.readForumRankMembers, { sid: '1', id: dashed.toUpperCase() })
  assert.deepStrictEqual(one.ranks[0].members, [{ id: B, name: 'Bob' }])

  // Only the server's own ranks.
  // Only the server's own ranks; vip's group was deleted above, so it has no members.
  assert.deepStrictEqual((await h.call(LG.readForumRankMembers, { sid: '0' })).ranks.map(r => [r.name, r.members.length]), [['vip', 0], ['builder', 0]])
})

test('back sync: a newly linked player is offered the linked groups their user is in', async () => {
  emitted.length = 0
  await LG.onLink(A, 5)
  await h.tick(100)

  assert.deepStrictEqual(emitted.filter(e => e.ev === 'eventSetRank').map(e => [e.room, e.d.id, e.d.rank, e.d.member]), [
    [room(1), A, 'donor', true],
  ])
  // Kept while the server answers, so the user stays in the group.
  await LG.syncUser(5)
  assert(members('Donor').includes('5'))

  // A server that doesn't take the change sends the player's ranks back.
  await h.call(LG.writePlayerRanks, { sid: '1', id: A, name: 'Alice', ranks: [] })
  await h.call(LG.writePlayerRanks, { sid: '1', id: B, name: 'Bob', ranks: [] })
  assert(!members('Donor').includes('5'))
})

test('a change made to match a server is not sent back, though the forum does not wait for its hooks', async () => {
  const join = Groups.join
  // As NodeBB does: the hook is fired, not awaited.
  Groups.join = async (name, uid) => { groups.get(name).members.add(String(uid)); if (hooks.join) hooks.join({ groupNames: [name], uid }) }
  try {
    emitted.length = 0
    await h.call(LG.writePlayerRanks, { sid: '1', id: A, name: 'Alice', ranks: ['donor'] })
    await h.tick(100)
    assert(members('Donor').includes('5'))
    assert.strictEqual(emitted.filter(e => e.ev === 'eventSetRank').length, 0)
  } finally {
    Groups.join = join
  }
})

const unlinkFromDb = (id, uid) => { db.sortedSetRemove(`uid:${uid}:yuuids`, id); db.sortedSetRemove(`yuuid:${id}:uids`, uid) }

test('unlinking a player takes back the ranks the forum gave it, and only those', async () => {
  // Bob has donor on server 1 already when he is linked again.
  await h.call(LG.writePlayerRanks, { sid: '1', id: B, name: 'Bob', ranks: ['donor'] })
  await LG.onLink(B, 5)
  // Alice is linked to uid 6 too, who is in Donor.
  db.sortedSetAdd('uid:6:yuuids', 1, A); db.sortedSetAdd(`yuuid:${A}:uids`, 2, '6')
  await h.tick()

  emitted.length = 0
  unlinkFromDb(A, 5); unlinkFromDb(B, 5)
  await LG.onUnlink(A, 5)
  await LG.onUnlink(B, 5)
  await h.tick(100)
  // uid 6 still gives Alice donor; Bob had donor himself. Bob was given
  // builder on server 0 when he was linked again (uid 5 is in Builder).
  assert.deepStrictEqual(emitted.filter(e => e.ev === 'eventSetRank').map(e => [e.room, e.d.id, e.d.rank, e.d.member]), [
    [room(0), B, 'builder', false],
  ])

  emitted.length = 0
  unlinkFromDb(A, 6)
  await LG.onUnlink(A, 6)
  await h.tick(100)
  assert.deepStrictEqual(emitted.filter(e => e.ev === 'eventSetRank').map(e => [e.room, e.d.id, e.d.rank, e.d.member]), [
    [room(1), A, 'donor', false],
  ])
  assert.deepStrictEqual(await read(db.getObject, `mi:yuuid:${A}:granted`), {})
  assert.strictEqual(await read(db.getObjectField, `mi:yuuid:${A}:ranks`, '1'), '[]')
  assert.strictEqual(await read(db.getObjectField, `mi:yuuid:${B}:ranks`, '1'), '["donor"]')
})

test('a group made on the forum is only linked once the settings list it, and unlinked when taken off', async () => {
  groups.set('Trusted', { data: { description: 'Trusted members', private: 0 }, members: new Set(['8']) })
  await h.call(LG.writeLinkedRanks, { sid: '1', ranks: [{ name: 'trusted' }] })

  // Not linked, left as it was, and listed for the admin.
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'trusted'), undefined)
  assert.strictEqual(groups.get('Trusted').data.private, 0)
  assert.deepStrictEqual(members('Trusted'), ['8'])
  assert.deepStrictEqual(await read(LG.getRefusedGroups, {}), ['Trusted'])

  // An admin lists it: the next linked ranks link it.
  h.settings.linkableGroups += '\nTrusted'
  await h.call(LG.writeLinkedRanks, { sid: '1', ranks: [{ name: 'trusted' }] })
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'trusted'), 'Trusted')
  assert.deepStrictEqual(await read(LG.getRefusedGroups, {}), [])

  // Taken off the list: unlinked again.
  h.settings.linkableGroups = h.settings.linkableGroups.replace('\nTrusted', '')
  await h.call(LG.writeLinkedRanks, { sid: '1', ranks: [{ name: 'trusted' }] })
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'trusted'), undefined)
  assert.deepStrictEqual(await read(db.getSortedSetRange, 'mi:server:1:linked-ranks', 0, -1), [])
})

test('a group exempt from a forum restriction is never linked, even when listed', async () => {
  const Meta = h.stubs['./src/meta']
  groups.set('Regulars', { data: { private: 0 }, members: new Set() })
  h.settings.linkableGroups += '\nRegulars'
  Meta.config.groupsExemptFromPostQueue = ['administrators', 'Global Moderators', 'Regulars']

  await h.call(LG.writeLinkedRanks, { sid: '1', ranks: [{ name: 'regulars' }] })
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'regulars'), undefined)

  Meta.config.groupsExemptFromPostQueue = ['administrators', 'Global Moderators']
  await h.call(LG.writeLinkedRanks, { sid: '1', ranks: [{ name: 'regulars' }] })
  assert.strictEqual(await read(db.getObjectField, 'mi:linked-groups', 'regulars'), 'Regulars')
})

test('the servers can make only so many forum groups', async () => {
  const before = Object.keys(db.store.get('mi:linked-groups:created') || {}).length
  const ranks = n => Array.from({ length: n }, (x, i) => ({ name: `rank-${i}` }))

  await h.call(LG.writeLinkedRanks, { sid: '1', ranks: ranks(LG.MAX_CREATED_GROUPS + 20) })

  assert.strictEqual(Object.keys(db.store.get('mi:linked-groups:created')).length, LG.MAX_CREATED_GROUPS)
  assert.strictEqual([...groups.keys()].filter(name => name.startsWith('rank-')).length, LG.MAX_CREATED_GROUPS - before)
  assert(h.logs.some(([level, text]) => level === 'warn' && /the most they can/.test(text)))
})

test('a server sending its rank members faster than they sync gets only the newest synced', async () => {
  const LGModule = LG
  let runs = 0
  const getRange = db.getSortedSetRange
  // Counts the syncs by their read of every linked player.
  db.getSortedSetRange = (...args) => { if (args[0] === 'yuuid:linked') runs++; return getRange(...args) }

  const ranks = [{ name: 'VIP', members: [] }]
  await Promise.all(Array.from({ length: 10 }, () => LGModule.syncRankMembers('0', ranks)))
  db.getSortedSetRange = getRange

  assert(runs <= 2, `${runs} syncs ran`)
})
