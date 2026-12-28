// Linked groups: forum groups kept in step with a Minecraft server's
// permission groups (ranks), both ways.
//
// The server owner chooses which ranks to link, in the Minecraft plugin's
// settings. The forum only acts on those:
//
//   linkedRanks   server -> forum   {ranks: [{name, prefix, rank}]}
//     The ranks the server links. Each gets a forum group of the same name,
//     or the existing forum group with that name. The rank's prefix is
//     used as the badge for groups the plugin creates.
//
//   playerRanks   server -> forum   {id, name, ranks: [name]}
//     The linked ranks a player is in, when they join or their ranks change.
//
//   ranksWithMembers (from "/nodebb syncgroups"), for ranks marked linked:
//     every player in each, so offline players get synced too. Links those
//     that linkedRanks left out because the server didn't have them yet.
//
//   eventSetRank  forum -> server   {id, name, rank, member}
//     A forum admin (anyone with admin:groups) put a linked user in a linked
//     group, or took them out. Changes made by anyone else are not sent.
//     Each of the user's players is put in the rank, or taken out of it, on
//     every server that links it. The server checks the rank is linked there,
//     and whether it takes changes from the forum for it. Also sent when a
//     player is linked to a user who is already in linked groups, and when
//     "/nodebb syncgroups" links a rank whose forum group has members.
//
//   forumRankMembers   server -> forum   {id?} -> {ranks: [{name, members: [{id, name}]}]}
//     For each rank the server links, the linked players whose users are in
//     its forum group: all of them, or only the player with that id. The
//     server adds them to the rank where it takes changes from the forum
//     ("back sync"), such as when a player joins.
//
// A user is in a linked group while one of their linked players is in the
// rank on some server. A user who unlinks a player leaves the groups only
// that player gave them, and the player is taken out of the ranks the forum
// gave it (see onUnlink).
//
// Only servers with the Trusted switch on (lib/trust.js) take part. An
// untrusted one links nothing: linkedRanks is refused, the ranks it sends of
// players are not stored, it isn't told who is in the forum groups or sent
// eventSetRank, and what it reported while it was trusted doesn't count.
// Turning the switch off forgets the ranks it linked and those of its players
// (see forgetServer). Turned on again, it links its ranks when it next
// connects, and a player's ranks there count once it sends them again.
//
// Groups that grant forum powers by name (administrators, Global Moderators,
// registered-users, ...) and privilege groups are never linked. A forum
// group made by an admin, not by this plugin, is linked only if an admin
// listed it in the settings (Forum Groups Servers May Link), and never if it
// holds privileges itself (moderates a category, has an admin:* privilege,
// ...) or is exempt from the post queue, new user restrictions or
// maintenance mode: a server could otherwise choose who has those powers.
// Such a group linked before it was given privileges, or taken off the list,
// is unlinked the next time the server sends its linked ranks. The groups a
// server asked for and didn't get are listed in the settings.
//
// A server makes a group for each rank it links that has no forum group,
// at most MAX_CREATED_GROUPS of them for all servers together, so that an
// API key can't fill the forum's group list.
//
// Keys:
//   mi:linked-groups              {[rank, lower case]: group name}
//   mi:linked-groups:by-group     {[group name]: rank, lower case}
//   mi:linked-groups:created      {[group name]: 1}, the groups made here
//   mi:linked-groups:refused      sorted set of the forum groups a server
//                                 asked to link that aren't listed in the
//                                 settings, by when it last asked
//   mi:server:<sid>:linked-ranks  sorted set of the ranks that server links
//   mi:server:<sid>:rank-changes  sorted set of the players whose ranks there
//                                 changed lately, by when, other than by
//                                 "/nodebb syncgroups"
//   mi:yuuid:<id>:ranks           {[sid]: JSON list of the player's ranks}, of
//                                 which only those the server links count
//   mi:yuuid:<id>:granted         {[sid]: JSON list of ranks the forum asked that
//                                  server to give the player, that the player
//                                  didn't already have}

const { db, Groups, Meta } = require('./nodebb')
const Config = require('./config')
const Logger = require('./logger')
const { trimUUID, stripFormatCodes, findFormatCodes, clip, readableOn } = require('./utils')
const { inOrderAsync } = require('./in-order')
const { getTrustedSids, isTrustedSid } = require('./trust')

const RANKS = 'mi:linked-groups'
const BY_GROUP = 'mi:linked-groups:by-group'
const CREATED = 'mi:linked-groups:created'
const REFUSED = 'mi:linked-groups:refused'
const serverRanksKey = sid => `mi:server:${sid}:linked-ranks`
const rankChangesKey = sid => `mi:server:${sid}:rank-changes`
const playerRanksKey = id => `mi:yuuid:${id}:ranks`
const grantedKey = id => `mi:yuuid:${id}:granted`

const MAX_RANKS = 200
const RANK_NAME = /^(?!_(?:id|key)$)[A-Za-z0-9_. -]{1,64}$/

// Shown on the Minecraft server.
const NOT_TRUSTED = "This server isn't trusted on the forum, so its groups aren't linked."

// Whether a rank can be linked. Names made only of digits are not used as
// group names, nor those every JavaScript object has, such as constructor:
// ranks are kept as the fields of an object.
const isRankName = name => typeof name === 'string' && RANK_NAME.test(name) && !/^\s*\d+\s*$/.test(name) && !(name in {}) && !(name.toLowerCase() in {})

// MongoDB has no fields with a $ in their name, and a group can have one.
const fieldOf = groupName => String(groupName).replace(/\$/g, '\uff04')

// The most forum groups the servers can make, together.
const MAX_CREATED_GROUPS = 100

// The most groups listed as asked for and refused.
const MAX_REFUSED = 50

// The settings that let a group's members past a forum restriction.
const EXEMPTIONS = ['groupsExemptFromPostQueue', 'groupsExemptFromNewUserRestrictions', 'groupsExemptFromMaintenanceMode']

// Database calls, as promises, with the callback forms every database has.
const call = (fn, ...args) => new Promise((resolve, reject) => fn(...args, (err, value) => (err ? reject(err) : resolve(value))))

const lower = name => String(name).toLowerCase()

// The group every user is in who isn't banned, and the one of those who are.
const REGISTERED_USERS = 'registered-users'
const BANNED_USERS = 'banned-users'

// Changes this module makes to groups itself, so that the hooks below do not
// send them back to the Minecraft servers: "uid:group".
const ourChanges = new Set()

const formatColors = {
  0: '#000000', 1: '#0000aa', 2: '#00aa00', 3: '#00aaaa', 4: '#aa0000', 5: '#aa00aa', 6: '#ffaa00', 7: '#aaaaaa',
  8: '#555555', 9: '#5555ff', a: '#55ff55', b: '#55ffff', c: '#ff5555', d: '#ff55ff', e: '#ffff55', f: '#ffffff',
}

// A rank's prefix as a badge: its text without format codes or the brackets
// around it, and the colour of its first colour code.
function badge (prefix, name) {
  const text = clip(stripFormatCodes(prefix).trim().replace(/^[[(<{]\s*(.*?)\s*[\])>}]$/, '$1'), 40)
  const code = findFormatCodes(prefix).find(code => code[0] === '#' || formatColors[code])

  const result = { userTitle: text || name }
  if (code) {
    result.labelColor = code[0] === '#' ? code : formatColors[code]
    // Dark text on the light colours.
    const isLight = code[0] === '#' ? readableOn(code) === '#000000' : ['7', 'a', 'b', 'e', 'f', '6'].includes(code)
    result.textColor = isLight ? '#000000' : '#ffffff'
  }
  return result
}

// What Groups.update must be given to leave as it is: it empties a group's
// description and icon, and before NodeBB 4.15 resets its colours, when they
// are left out.
const keptLook = group => Object.fromEntries(['description', 'icon', 'labelColor', 'textColor'].map(field => [field, (group && group[field]) || '']))

// The groups of everyone not signed in, search engines and other forums. Not
// every NodeBB version refuses a group of these names.
const EVERYONE_ELSE = ['guests', 'spiders', 'fediverse']

// Both names of the group, which NodeBB 4.17 renamed: one that isn't reserved
// on the version that runs now would have its powers after the next upgrade.
const GLOBAL_MODERATORS = ['Global Moderators', 'global-moderators']

// Whether a forum group must never be linked: it gives forum powers by name.
function isProtected (groupName) {
  const reserved = [...(Groups.systemGroups || []), ...(Groups.ephemeralGroups || []), ...EVERYONE_ELSE, ...GLOBAL_MODERATORS]

  return reserved.some(name => lower(name) === lower(groupName)) ||
    (typeof Groups.isPrivilegeGroup === 'function' && Groups.isPrivilegeGroup(groupName))
}

// Whether an admin listed a forum group in the settings as one the servers
// may link. Names are compared ignoring case, as the forum does.
function isApproved (groupName) {
  return Config.getLinkableGroups().some(name => name.toLowerCase() === String(groupName).toLowerCase())
}

// Whether the forum's settings exempt a group's members from a restriction,
// such as the post queue.
function isExempt (groupName) {
  const config = (Meta && Meta.config) || {}

  return EXEMPTIONS.some(setting => {
    let names = config[setting]
    if (typeof names === 'string') {
      try { names = JSON.parse(names) } catch (e) { names = names.split(',') }
    }
    return Array.isArray(names) && names.some(name => String(name).trim() === groupName)
  })
}

// Whether a forum group is a member of any privilege group, so that its
// members have privileges through it, or is exempt from a forum restriction.
// Assume yes if the check fails.
async function holdsPrivileges (groupName) {
  if (isExempt(groupName)) return true
  if (typeof Groups.isMemberOfGroups !== 'function' || typeof Groups.isPrivilegeGroup !== 'function') return true

  const privilegeGroups = ((await call(db.getSortedSetRange, 'groups:createtime', 0, -1)) || []).filter(name => Groups.isPrivilegeGroup(name))
  if (!privilegeGroups.length) return false

  return (await Groups.isMemberOfGroups(groupName, privilegeGroups)).some(Boolean)
}

// The forum group of a rank, or null.
async function getGroup (rank) {
  return (await call(db.getObjectField, RANKS, lower(rank))) || null
}

// The rank of a forum group, or null.
async function getRank (groupName) {
  return (await call(db.getObjectField, BY_GROUP, fieldOf(groupName))) || null
}

// Whether a server made a forum group, by linking a rank.
async function isCreated (groupName) {
  return !!(await call(db.getObjectField, CREATED, fieldOf(groupName)))
}

// The forum group of a rank, made or found if there is none yet. One at a
// time: servers that start together link the same ranks.
// sid: the server that links the rank. asked: every rank it links, lower case.
const ensureGroup = (rank, sid, asked) => inOrderAsync('linked-groups', () => ensureGroupNow(rank, sid, asked))

async function ensureGroupNow ({ name, prefix }, sid, asked) {
  // The switch can be turned off while a server's ranks are being linked.
  if (!await isTrustedSid(sid)) return null

  const known = await getGroup(name)

  if (known && await Groups.exists(known)) {
    if (await isHeldByAnother(known, name, sid, asked)) {
      await call(db.deleteObjectFields, RANKS, [lower(name)])
      return null
    }
    const created = await isCreated(known)
    // As when the forum stopped halfway through storing the link.
    if (await getRank(known) !== lower(name)) await setLink(name, known)

    // A group of the forum's that is no longer listed in the settings, or
    // was given privileges since it was linked.
    if (!created && !isApproved(known)) {
      await removeLink(known)
      await refuse(known)
      Logger.warn(`Rank "${name}" was unlinked: the forum group ${known} is not one the settings let servers link.`)
      return null
    }
    if (!created && await holdsPrivileges(known)) {
      await removeLink(known)
      Logger.warn(`Rank "${name}" was unlinked: the forum group ${known} has privileges.`)
      return null
    }

    // Only the look of groups made here follows the prefix.
    if (created) {
      const group = await Groups.getGroupData(known)
      const look = badge(prefix, name)
      if (group && (group.userTitle !== look.userTitle || (look.labelColor && group.labelColor !== look.labelColor))) {
        await Groups.update(known, { ...keptLook(group), ...look })
      }
    }
    return known
  }

  // An existing forum group with this name: link it.
  const existing = await findGroupByName(name)

  if (existing) {
    if (isProtected(existing)) {
      Logger.warn(`Rank "${name}" was not linked: the forum group ${existing} can't be linked.`)
      return null
    }
    const created = await isCreated(existing)
    if (!created && !isApproved(existing)) {
      await refuse(existing)
      Logger.warn(`Rank "${name}" was not linked: the forum group ${existing} was made on the forum. An admin can let servers link it in the plugin's settings.`)
      return null
    }
    if (await isHeldByAnother(existing, name, sid, asked)) return null

    // Made for this rank by another process of the forum, or by one that
    // stopped before it stored the link, or for a rank renamed since.
    if (created) {
      await setLink(name, existing)
      return existing
    }
    if (await holdsPrivileges(existing)) {
      Logger.warn(`Rank "${name}" was not linked: the forum group ${existing} has privileges.`)
      return null
    }

    // Only admins may put users in it, as for a group made here.
    const group = await Groups.getGroupData(existing)
    await Groups.update(existing, { ...keptLook(group), private: 1, disableJoinRequests: 1 })
    await setLink(name, existing)
    await call(db.sortedSetRemove, REFUSED, existing)

    Logger.info(`Linked rank "${name}" to the forum group ${existing}.`)
    return existing
  }

  if (isProtected(name)) {
    Logger.warn(`Rank "${name}" was not linked: a forum group of that name would give forum powers.`)
    return null
  }

  if (Object.keys((await call(db.getObject, CREATED)) || {}).length >= MAX_CREATED_GROUPS) {
    Logger.warn(`Rank "${name}" was not linked: the servers have made ${MAX_CREATED_GROUPS} forum groups, the most they can.`)
    return null
  }

  // Marked first: a group without the mark is one made on the forum, which
  // the servers may not link.
  await call(db.setObjectField, CREATED, fieldOf(name), 1)
  const description = `Players in the ${name} group on the Minecraft server.`
  try {
    await Groups.create({
      name,
      ...badge(prefix, name),
      userTitleEnabled: 1,
      description,
      private: 1,
      hidden: 0,
      disableJoinRequests: 1,
    })
  } catch (err) {
    // Another process of the forum may have made it at the same time, for a
    // second server with this rank. One a user has just made is not used.
    const group = await Groups.exists(name) ? await Groups.getGroupData(name) : null
    if (!group || group.description !== description) {
      await call(db.deleteObjectFields, CREATED, [fieldOf(name)])
      throw err
    }
  }
  await setLink(name, name)
  await call(db.sortedSetRemove, REFUSED, name)

  // NodeBB makes every group with the default colours, whatever it is given.
  const look = badge(prefix, name)
  if (look.labelColor) await Groups.update(name, { ...keptLook(await Groups.getGroupData(name)), ...look })

  Logger.info(`Made the forum group ${name} for rank "${name}".`)
  return name
}

// Whether a forum group is the one of another rank that a server links. A
// group has one rank: each would take out the players of the other. One of a
// rank no server links any more, such as one renamed on the server, is free.
async function isHeldByAnother (groupName, name, sid, asked) {
  const rank = await getRank(groupName)
  if (!rank || rank === lower(name) || await getGroup(rank) !== groupName) return false

  // What this server links is what it asks for now, not what is stored.
  const others = (await getRankServers(rank)).filter(other => String(other) !== String(sid))
  if (!others.length && !asked.has(rank)) return false

  Logger.warn(`Rank "${name}" was not linked: the forum group ${groupName} is the one of rank "${rank}".`)
  return true
}

// Group names are unique, ignoring case.
async function findGroupByName (name) {
  if (await Groups.exists(name)) return name
  if (typeof Groups.getGroupNameByGroupSlug !== 'function') return null

  const slugify = require.main.require('./src/slugify')
  return (typeof slugify === 'function' && await Groups.getGroupNameByGroupSlug(slugify(name))) || null
}

async function setLink (rank, groupName) {
  await forgetRanksOf(groupName, lower(rank))
  await call(db.setObjectField, RANKS, lower(rank), groupName)
  await call(db.setObjectField, BY_GROUP, fieldOf(groupName), lower(rank))
}

// Lists a forum group a server asked to link, for the settings to show.
async function refuse (groupName) {
  await call(db.sortedSetAdd, REFUSED, Date.now(), groupName)
  const extra = await call(db.getSortedSetRevRange, REFUSED, MAX_REFUSED, -1)
  if (extra && extra.length) await call(db.sortedSetRemove, REFUSED, extra)
}

// The forum groups servers asked to link and didn't get, because the
// settings don't list them, the most recent first. Groups that no longer
// exist, or have been listed since, are left out.
async function getRefusedGroups () {
  const names = (await call(db.getSortedSetRevRange, REFUSED, 0, MAX_REFUSED - 1)) || []
  const refused = []

  for (const name of names) {
    if (!isApproved(name) && !await isCreated(name) && await Groups.exists(name)) refused.push(name)
  }

  return refused
}

// All of the group's, but the one that is kept.
async function forgetRanksOf (groupName, kept) {
  const links = (await call(db.getObject, RANKS)) || {}
  const ranks = Object.keys(links).filter(rank => links[rank] === groupName && rank !== kept)
  if (ranks.length) await call(db.deleteObjectFields, RANKS, ranks)
}

async function removeLink (groupName) {
  await forgetRanksOf(groupName)
  await call(db.deleteObjectFields, BY_GROUP, [fieldOf(groupName)])
  await call(db.deleteObjectFields, CREATED, [fieldOf(groupName)])
}

// The servers that may link groups. What is stored of the others doesn't
// count, so every reader of all servers' ranks goes through this.
const getLinkingSids = async () => getTrustedSids(await call(db.getSortedSetRange, 'mi:servers', 0, -1))

// The ranks a server links, lower case.
async function getServerRanks (sid) {
  return call(db.getSortedSetRange, serverRanksKey(sid), 0, -1)
}

// A player's ranks on each server: {[sid]: [rank]}, lower case.
async function getPlayerRanks (id) {
  const stored = (await call(db.getObject, playerRanksKey(id))) || {}
  const ranks = {}
  for (const sid of Object.keys(stored)) {
    try { ranks[sid] = JSON.parse(stored[sid]) } catch (e) { ranks[sid] = [] }
  }
  return ranks
}

async function setPlayerRanks (id, sid, ranks) {
  await call(db.setObjectField, playerRanksKey(id), String(sid), JSON.stringify([...new Set(ranks.map(lower))]))
}

// The same for a change the server told of, or the forum asked it for. It
// counts over a "/nodebb syncgroups" whose list may have been made before it.
async function changePlayerRanks (id, sid, ranks) {
  await call(db.sortedSetAdd, rankChangesKey(sid), Date.now(), id)
  await setPlayerRanks(id, sid, ranks)
}

const forgetOldRankChanges = sid => call(db.sortedSetsRemoveRangeByScore, [rankChangesKey(sid)], '-inf', Date.now() - 60 * 60 * 1000)

// What reads a player's ranks to change them runs one at a time, so that none
// undoes another's change.
const changingRanksOf = (id, task) => inOrderAsync(`ranks:${id}`, task)

// The ranks the forum gave a player on each server: {[sid]: [rank]}.
async function getGranted (id) {
  const stored = (await call(db.getObject, grantedKey(id))) || {}
  const granted = {}
  for (const sid of Object.keys(stored)) {
    try { granted[sid] = JSON.parse(stored[sid]) } catch (e) { granted[sid] = [] }
  }
  return granted
}

async function setGranted (id, sid, ranks) {
  if (ranks.length) {
    await call(db.setObjectField, grantedKey(id), String(sid), JSON.stringify([...new Set(ranks)]))
  } else {
    await call(db.deleteObjectFields, grantedKey(id), [String(sid)])
  }
}

// Puts a user in the linked groups their players' ranks give them, and takes
// them out of the others. A user's syncs run one at a time: one that read
// the ranks before a change could otherwise undo what a later one did.
// A banned user's groups are left as the ban made them. unbanned is for a
// user whose ban is just ending, who may still be in the group of banned users.
const userSyncs = new Map()

function syncUser (uid, { unbanned = false } = {}) {
  uid = parseInt(uid, 10)
  if (!(uid > 0)) return Promise.resolve()

  const queued = userSyncs.get(uid)
  // One that hasn't started yet will read the newest ranks.
  if (queued && queued.waiting) {
    queued.unbanned = queued.unbanned || unbanned
    return queued.promise
  }

  const sync = { waiting: true, unbanned }
  const before = queued ? queued.promise.catch(() => {}) : Promise.resolve()

  sync.promise = before.then(() => {
    sync.waiting = false
    return syncUserNow(uid, sync.unbanned)
  }).finally(() => {
    if (userSyncs.get(uid) === sync) userSyncs.delete(uid)
  })

  userSyncs.set(uid, sync)

  return sync.promise
}

async function syncUserNow (uid, unbanned) {
  if (!unbanned && await Groups.isMember(uid, BANNED_USERS)) return

  const ids = await call(db.getSortedSetRange, `uid:${uid}:yuuids`, 0, -1)
  const wanted = new Set()
  const serverRanks = {}

  for (const sid of await getLinkingSids()) serverRanks[sid] = await getServerRanks(sid)

  for (const id of ids) {
    const ranks = await getPlayerRanks(id)
    for (const sid of Object.keys(ranks)) {
      // Only what servers still link, and may link.
      ranks[sid].filter(rank => (serverRanks[sid] || []).includes(rank)).forEach(rank => wanted.add(rank))
    }
  }

  // Groups whose rank no trusted server links any more are left as they are.
  const active = new Set(Object.values(serverRanks).flat())
  const links = (await call(db.getObject, RANKS)) || {}

  for (const rank of Object.keys(links).filter(rank => active.has(rank))) {
    const groupName = links[rank]
    if (!await Groups.exists(groupName)) continue

    const isMember = await Groups.isMember(uid, groupName)
    const shouldBe = wanted.has(rank)
    if (isMember === shouldBe) continue

    if (isMember && [...linkingSyncs].some(({ waiting }) => waiting.has(`${uid}:${rank}`))) continue

    const change = `${uid}:${groupName}`
    ourChanges.add(change)
    try {
      if (shouldBe) {
        await Groups.join(groupName, uid)
      } else {
        await Groups.leave(groupName, uid)
      }
      Logger.verbose(`${shouldBe ? 'Added' : 'Removed'} uid ${uid} ${shouldBe ? 'to' : 'from'} the linked group ${groupName}.`)
    } finally {
      ourChanges.delete(change)
    }
  }
}

async function syncPlayer (id) {
  for (const uid of await call(db.getSortedSetRange, `yuuid:${id}:uids`, 0, -1)) await syncUser(uid)
}

// Links these ranks of a server, and gives those that could be, lower case.
// others: the ranks it links besides, lower case.
async function linkRanks (sid, asked, others = []) {
  const ranks = asked.slice(0, MAX_RANKS).filter(rank => {
    if (!rank || typeof rank.name !== 'string' || !RANK_NAME.test(rank.name)) return false
    if (isRankName(rank.name)) return true
    Logger.warn(`Rank "${rank.name}" was not linked: its name can't be used for a forum group.`)
    return false
  })

  const all = new Set([...others, ...ranks.map(rank => lower(rank.name))])
  const linked = []
  for (const rank of ranks) {
    try {
      if (await ensureGroup({ name: rank.name, prefix: typeof rank.prefix === 'string' ? rank.prefix : '' }, sid, all)) linked.push(lower(rank.name))
    } catch (err) {
      Logger.error(`Could not link rank "${rank.name}":`, err.message || err)
    }
  }
  return linked
}

// The "linkedRanks" event.
async function writeLinkedRanks (data) {
  if (!(data && Array.isArray(data.ranks))) throw new Error('No ranks were submitted.')
  const sid = data.sid
  if (!await isTrustedSid(sid)) throw new Error(NOT_TRUSTED)
  const linked = await linkRanks(sid, data.ranks)
  // Turned off meanwhile.
  if (!await isTrustedSid(sid)) throw new Error(NOT_TRUSTED)

  // If the server stops linking a rank, leave its group alone. The list is
  // never empty in between, so that a sync running now doesn't miss a rank.
  const stale = (await getServerRanks(sid)).filter(rank => !linked.includes(rank))
  if (linked.length) await call(db.sortedSetAdd, serverRanksKey(sid), linked.map(() => 0), linked)
  if (stale.length) await call(db.sortedSetRemove, serverRanksKey(sid), stale)
  await forgetOldRankChanges(sid)
}

// The "playerRanks" event.
async function writePlayerRanks (data) {
  const id = trimUUID(String((data && data.id) || '')).toLowerCase()
  if (!/^[0-9a-f]{32}$/.test(id) || !Array.isArray(data.ranks)) throw new Error('Invalid data sent to playerRanks.')

  if (!await isTrustedSid(data.sid)) return

  // Also those not linked: a sync running now may be about to link them.
  const ranks = data.ranks.slice(0, MAX_RANKS).filter(rank => typeof rank === 'string' && RANK_NAME.test(rank))
  // Nothing is stored of a player the forum doesn't know when the server
  // reports too many of those. The ranks come again when the player joins.
  const admitted = await call(require('./players').admitPlayers, data.sid, [{ id }])
  if (!admitted.length) return
  await changingRanksOf(id, async () => {
    if (await isTrustedSid(data.sid)) await changePlayerRanks(id, data.sid, ranks)
  })
  await syncPlayer(id)
}

// From "ranksWithMembers": every player in the ranks this server links.
// ranks: [{name, prefix, linked, truncated, members: [{id, name}]}], already
// cleaned. One marked linked that isn't yet, as it was made on the server
// after that connected, is linked now. A rank with more members than are kept
// (truncated) only adds players: the players not listed keep it as they had it.
// received: when the list came. The server takes a moment to make it, and the
// forum to come to it, so a player whose ranks changed since is left as is.
//
// It can take long, so it looks at the Trusted switch as it goes, and stops
// once that is off. forgetServer then undoes what it did.
const LIST_AGE = 10 * 1000

async function syncRankMembers (sid, ranks, received = Date.now()) {
  if (!await isTrustedSid(sid)) return

  const linked = [...await getServerRanks(sid)]
  const added = await linkRanks(sid, ranks.filter(rank => rank.linked && !linked.includes(lower(rank.name))), linked)
  linked.push(...added)
  if (!linked.length) return

  const byPlayer = {}
  const truncated = new Set()
  ranks.filter(rank => linked.includes(lower(rank.name))).forEach(rank => {
    if (rank.truncated) {
      truncated.add(lower(rank.name))
      Logger.warn(`Rank "${rank.name}" on server ${sid} has too many members to sync them all; its players are only added.`)
    }
    rank.members.forEach(member => { (byPlayer[member.id] = byPlayer[member.id] || []).push(lower(rank.name)) })
  })

  // Those in no linked rank have none here now.
  const applyList = id => changingRanksOf(id, async () => {
    if (await call(db.sortedSetScore, rankChangesKey(sid), id) >= received - LIST_AGE) return
    let ranks = byPlayer[id] || []
    if (truncated.size) ranks = ranks.concat(((await getPlayerRanks(id))[sid] || []).filter(rank => truncated.has(rank)))
    await setPlayerRanks(id, sid, ranks)
  })
  await forgetOldRankChanges(sid)

  const uids = await call(db.getSortedSetRange, 'mi:uid:linked', 0, -1)
  const waiting = new Set()
  const linking = { sid: String(sid), ranks: added, waiting }
  linkingSyncs.add(linking)

  try {
    // Before the ranks count as linked: from then on, any change of a player's
    // ranks takes their user out of the groups those don't give.
    const offers = await findOffers(added, uids, waiting, (id, rank) => (byPlayer[id] || []).includes(rank))
    for (const { uid, rank, ids } of offers) {
      for (const id of ids) {
        if (!await isTrustedSid(sid)) return
        await applyList(id)
        if (waiting.has(`${uid}:${rank}`)) await noteAskedRank(id, sid, rank, true)
      }
    }
    if (!await isTrustedSid(sid)) return
    if (added.length) await call(db.sortedSetAdd, serverRanksKey(sid), added.map(() => 0), added)

    // Every linked player.
    for (const id of await call(db.getSortedSetRange, 'yuuid:linked', 0, -1)) {
      if (!await isTrustedSid(sid)) return
      await applyList(id)
    }

    for (const { uid, rank, ids } of offers) {
      const stillLinked = await call(db.getSortedSetRange, `uid:${uid}:yuuids`, 0, -1)
      for (const id of ids) {
        // No longer when an admin has taken the user out, or they have
        // unlinked the player, meanwhile. The rank itself can be missing from
        // the player's: the server can have told of them before it was asked.
        const granted = (await getGranted(id))[sid] || []
        if (!granted.includes(rank) || !waiting.has(`${uid}:${rank}`)) continue
        if (stillLinked.includes(id)) await askServers([id], rank, true, [sid])
        else await noteAskedRank(id, sid, rank, false)
      }
      waiting.delete(`${uid}:${rank}`)
    }
  } finally {
    linkingSyncs.delete(linking)
  }

  for (const uid of uids) await syncUser(uid)
}

// The syncs running in this process, each {sid, ranks, waiting}: the ranks it
// links, and the users in their groups it has still to offer to its server, as
// "uid:rank". They aren't taken out of the rank's group until then.
const linkingSyncs = new Set()

// For ranks linked by a sync. The server hasn't seen who was in their forum
// groups before, as it does when it connects, so it is asked to put them in
// the ranks, as when a player is linked. Without this they would be taken out
// of the groups. Finds these users, with their players who don't have the
// rank, each user's ranks together. Adds every member to waiting.
async function findOffers (ranks, uids, waiting, hasRank) {
  const offers = []
  for (const rank of uids.length ? ranks : []) {
    const groupName = await call(db.getObjectField, RANKS, rank)
    if (!groupName || !await Groups.exists(groupName)) continue

    const inGroup = await Groups.isMembers(uids, groupName)
    const members = uids.filter((uid, i) => inGroup[i])
    members.forEach(uid => waiting.add(`${uid}:${rank}`))
    for (const uid of members) {
      const ids = (await call(db.getSortedSetRange, `uid:${uid}:yuuids`, 0, -1)).filter(id => !hasRank(id, rank))
      if (ids.length) offers.push({ uid, rank, ids })
    }
  }
  return offers.sort((a, b) => a.uid - b.uid)
}

// A sync goes through every linked user, so a server's syncs run one at a
// time. One asked for while another runs waits for it, and a third replaces
// the one waiting, with the newest ranks: sending them faster than they are
// synced only makes the forum sync the newest.
const rankSyncs = new Map()

function queueRankSync (sid, ranks, received = Date.now()) {
  const key = String(sid)
  const queued = rankSyncs.get(key)

  if (queued && queued.waiting) {
    Object.assign(queued, { ranks, received })
    return queued.promise
  }

  const sync = { ranks, received, waiting: true }

  return afterRankSyncs(key, sync, () => {
    sync.waiting = false
    return syncRankMembers(sid, sync.ranks, sync.received)
  })
}

function afterRankSyncs (key, sync, task) {
  const queued = rankSyncs.get(key)
  const before = queued ? queued.promise.catch(() => {}) : Promise.resolve()

  sync.promise = before.then(task).finally(() => {
    if (rankSyncs.get(key) === sync) rankSyncs.delete(key)
  })

  rankSyncs.set(key, sync)

  return sync.promise
}

// The Trusted switch of a server was turned off: forgets the ranks it links
// and those of its players, and takes the players' users out of the groups
// only it gave them. Without this the old ranks would count again when the
// switch is turned on. After the server's syncs, as one may still be storing
// ranks; one asked for later waits for this.
async function forgetServer (sid) {
  const since = Date.now()
  const forgotten = afterRankSyncs(String(sid), { waiting: false }, () => forgetRanksFrom(sid, since))

  // At once, not in turn: by then the server may be trusted again, and have
  // linked its ranks anew.
  await Promise.all([call(db.delete, serverRanksKey(sid)), forgotten])
}

const FORGET_BATCH = 500

// since: when the switch was turned off. Ranks the server sent later, trusted
// again, are kept.
async function forgetRanksFrom (sid, since) {
  const field = String(sid)
  const linked = new Set(await call(db.getSortedSetRange, 'yuuid:linked', 0, -1))
  const ids = ((await db.scan({ match: playerRanksKey('*') })) || []).map(key => key.split(':')[2])
  // The linked players first: only they have users to take out of groups.
  const ordered = [...ids.filter(id => linked.has(id)), ...ids.filter(id => !linked.has(id))]

  for (let i = 0; i < ordered.length; i += FORGET_BATCH) {
    const batch = ordered.slice(i, i + FORGET_BATCH)
    const stored = await call(db.getObjectsFields, batch.map(playerRanksKey), [field])

    for (const id of batch.filter((id, j) => stored[j] && stored[j][field])) {
      try {
        await changingRanksOf(id, async () => {
          if (await call(db.sortedSetScore, rankChangesKey(sid), id) > since) return
          await call(db.deleteObjectFields, playerRanksKey(id), [field])
        })
        await syncPlayer(id)
      } catch (err) {
        Logger.error(`Could not forget the ranks of player ${id} on server ${sid}:`, err.message || err)
      }
    }
  }
}

// At the start of the forum: the servers whose switch was turned off before
// that made the forum forget their ranks.
async function forgetUntrustedServers () {
  const sids = await call(db.getSortedSetRange, 'mi:servers', 0, -1)
  const trusted = await getTrustedSids(sids)

  for (const sid of sids) {
    if (!trusted.includes(sid) && (await getServerRanks(sid)).length) await forgetServer(sid)
  }
}

// The trusted servers that link a rank, or are just about to.
async function getRankServers (rank) {
  const sids = []
  for (const sid of await getLinkingSids()) {
    const isLinking = [...linkingSyncs].some(sync => sync.sid === String(sid) && sync.ranks.includes(rank))
    if (isLinking || (await getServerRanks(sid)).includes(rank)) sids.push(sid)
  }
  return sids
}

function sendSetRank (sid, payload) {
  require('./sockets').getMinecraftSocket({ sid }, (err, socket) => {
    if (!err) socket.emit('eventSetRank', payload)
  })
}

// Asks every server that links the rank, or only these, to put the players in
// it, or take them out. Never one that isn't trusted.
async function askServers (ids, rank, member, sids) {
  sids = sids ? await getTrustedSids(sids) : await getRankServers(rank)

  for (const id of ids) {
    const name = await call(db.getObjectField, `yuuid:${id}`, 'name')

    for (const sid of sids) {
      await noteAskedRank(id, sid, rank, member)
      if (!name) continue
      // Rank names are stored lowercase; servers match them case-insensitively.
      sendSetRank(sid, { id, name, rank, member })
    }
  }
}

// Records a change a server is asked for before it answers, so that the user
// stays in the group until the server confirms or reverts it.
const noteAskedRank = (id, sid, rank, member) => changingRanksOf(id, async () => {
  const [{ [sid]: ranks = [] }, { [sid]: given = [] }] = await Promise.all([getPlayerRanks(id), getGranted(id)])
  await changePlayerRanks(id, sid, member ? ranks.concat(rank) : ranks.filter(r => r !== rank))

  // Track ranks the forum granted so they can be revoked on unlink. Ranks
  // the player already had aren't ours to remove.
  if (member && !ranks.includes(rank) && !given.includes(rank)) await setGranted(id, sid, given.concat(rank))
  if (!member && given.includes(rank)) await setGranted(id, sid, given.filter(r => r !== rank))
})

// Whether the change was made by someone who may manage groups in the ACP.
// NodeBB passes the user whose request made the change as `caller`; a change
// made with no request behind it has none.
async function isAdminChange (caller) {
  const callerUid = parseInt(caller && caller.uid, 10)
  if (!(callerUid > 0)) return false

  const Privileges = require.main.require('./src/privileges')
  return !!(Privileges.admin && typeof Privileges.admin.can === 'function' && await Privileges.admin.can('admin:groups', callerUid))
}

// An admin changed a linked group's members: tell the servers. Other
// changes (a user joining or leaving, a group owner adding or removing a
// member, ...) aren't sent. Instead the user's linked groups are reset to
// match their players' ranks.
async function onMembershipChange (groupNames, uid, member, caller) {
  uid = parseInt(uid, 10)
  if (!(uid > 0)) return

  // Before anything is awaited: the forum doesn't wait for its hooks, so a
  // change made here is only marked until the call that made it returns.
  groupNames = [].concat(groupNames || []).filter(groupName => !ourChanges.has(`${uid}:${groupName}`))
  if (!groupNames.length) return

  // A user with no linked player is left in the groups an admin gave them.
  const ids = await call(db.getSortedSetRange, `uid:${uid}:yuuids`, 0, -1)
  if (!ids.length) return

  // A ban takes the user out of all groups, and its end puts them back. No
  // admin changed the user's ranks, so the servers aren't asked to. Ranks that
  // changed during the ban are caught up with at its end.
  if (groupNames.includes(REGISTERED_USERS)) return member ? syncUser(uid, { unbanned: true }) : undefined

  const ranks = []
  for (const groupName of groupNames) {
    const rank = await getRank(groupName)
    if (rank) ranks.push([groupName, rank])
  }
  if (!ranks.length) return

  if (!await isAdminChange(caller)) {
    Logger.verbose(`uid ${uid} was ${member ? 'added to' : 'removed from'} ${ranks.map(([groupName]) => groupName).join(', ')} by someone who isn't a forum admin; not sent to the game.`)
    return syncUser(uid)
  }

  for (const [groupName, rank] of ranks) {
    if (!member) linkingSyncs.forEach(({ waiting }) => waiting.delete(`${uid}:${rank}`))
    await askServers(ids, rank, member)

    Logger.verbose(`uid ${uid} was ${member ? 'added to' : 'removed from'} the linked group ${groupName} on the forum.`)
  }

  // The user's other players may still give them the group.
  await syncUser(uid)
}

// A player was just linked to a user. The servers are asked to put the
// player in the linked groups the user is already in. Servers that don't take
// changes from the forum say so, and the user leaves the groups only the
// player's ranks would give.
async function onLink (id, uid) {
  const links = (await call(db.getObject, RANKS)) || {}

  // All of them before the first is asked for: the server's answer to that
  // can take the user out of the others until it has answered those too.
  const ranks = []
  for (const rank of Object.keys(links)) {
    if (await Groups.exists(links[rank]) && await Groups.isMember(uid, links[rank])) ranks.push(rank)
  }
  for (const rank of ranks) await askServers([id], rank, true)
}

// A player was just unlinked from a user. The ranks the forum gave the player
// are taken back, on the servers it gave them on, unless a user the player
// is still linked to is in the rank's group. A server that isn't trusted isn't
// asked; what the forum gave there stays noted. Then the user leaves the groups
// only that player gave them.
async function onUnlink (id, uid) {
  const granted = await getGranted(id)
  const sids = await getTrustedSids(Object.keys(granted))

  if (sids.length) {
    const links = (await call(db.getObject, RANKS)) || {}
    const uids = await call(db.getSortedSetRange, `yuuid:${id}:uids`, 0, -1)
    const name = await call(db.getObjectField, `yuuid:${id}`, 'name')
    const stillGiven = {}

    for (const sid of sids) {
      for (const rank of granted[sid]) {
        if (stillGiven[rank] === undefined) {
          const groupName = links[rank]
          stillGiven[rank] = false
          if (groupName && uids.length && await Groups.exists(groupName)) {
            for (const other of uids) if (await Groups.isMember(other, groupName)) stillGiven[rank] = true
          }
        }
        if (stillGiven[rank]) continue

        await noteAskedRank(id, sid, rank, false)
        if (name) sendSetRank(sid, { id, name, rank, member: false })
        Logger.verbose(`Asked server ${sid} to take ${name || id} out of rank "${rank}", which the forum gave.`)
      }
    }
  }

  await syncUser(uid)
  await syncPlayer(id)
}

// The "forumRankMembers" event.
async function readForumRankMembers (data) {
  const only = data && data.id ? trimUUID(String(data.id)).toLowerCase() : null
  if (only && !/^[0-9a-f]{32}$/i.test(only)) throw new Error('Invalid data sent to forumRankMembers.')

  if (!await isTrustedSid(data.sid)) return { ranks: [] }

  const links = (await call(db.getObject, RANKS)) || {}
  const serverRanks = await getServerRanks(data.sid)

  // The forum group of each of the server's ranks that has one.
  const groupOf = {}
  for (const rank of serverRanks) {
    if (links[rank] && await Groups.exists(links[rank])) groupOf[rank] = links[rank]
  }
  const groupNames = [...new Set(Object.values(groupOf))]

  // Sent on every join: only that player's users are looked at.
  if (only) {
    const inGroup = new Set()
    const name = await call(db.getObjectField, `yuuid:${only}`, 'name')

    if (name && groupNames.length) {
      for (const uid of await call(db.getSortedSetRange, `yuuid:${only}:uids`, 0, -1)) {
        (await Groups.isMemberOfGroups(uid, groupNames)).forEach((isMember, i) => { if (isMember) inGroup.add(groupNames[i]) })
      }
    }

    return { ranks: serverRanks.map(rank => ({ name: rank, members: inGroup.has(groupOf[rank]) ? [{ id: only, name }] : [] })) }
  }

  // Every member of every group, read in a few batches.
  const memberLists = await Promise.all(groupNames.map(groupName => Groups.getMembers(groupName, 0, -1)))
  const uids = [...new Set(memberLists.flat().map(String))]
  const idLists = uids.length ? await db.getSortedSetsMembers(uids.map(uid => `uid:${uid}:yuuids`)) : []
  const idsOf = {}
  uids.forEach((uid, i) => { idsOf[uid] = idLists[i] || [] })

  const ids = [...new Set(idLists.flat())]
  const players = ids.length ? await call(db.getObjectsFields, ids.map(id => `yuuid:${id}`), ['name']) : []
  const nameOf = {}
  ids.forEach((id, i) => { nameOf[id] = players[i] && players[i].name })

  const membersOf = {}
  groupNames.forEach((groupName, i) => {
    const seen = new Set()
    membersOf[groupName] = []
    for (const uid of memberLists[i].map(String)) {
      for (const id of idsOf[uid]) {
        if (seen.has(id)) continue
        seen.add(id)
        if (nameOf[id]) membersOf[groupName].push({ id, name: nameOf[id] })
      }
    }
  })

  return { ranks: serverRanks.map(rank => ({ name: rank, members: groupOf[rank] ? membersOf[groupOf[rank]] : [] })) }
}

// A forum group was renamed: its link, and its line in the settings, follow.
async function onRename (old, name) {
  // The forum keeps its list of group names until a group is made or
  // deleted, with the old name of this one in it.
  const cache = require.main.require('./src/cache')
  if (cache && typeof cache.del === 'function') cache.del('zset:groups:createtime')

  await approveRenamed(old, name)

  if (await call(db.isSortedSetMember, REFUSED, old)) {
    await call(db.sortedSetRemove, REFUSED, old)
    await refuse(name)
  }

  const rank = await getRank(old)
  if (!rank) return

  const created = await isCreated(old)
  await setLink(rank, name)
  if (created) await call(db.setObjectField, CREATED, fieldOf(name), 1)
  await call(db.deleteObjectFields, BY_GROUP, [fieldOf(old)])
  await call(db.deleteObjectFields, CREATED, [fieldOf(old)])
}

// Without this the group would no longer be one the servers may link, and
// lose its link the next time a server starts.
const approveRenamed = (old, name) => inOrderAsync('settings', async () => {
  const fields = await Config.getFields()
  const names = String(fields.linkableGroups || '').split('\n').map(line => line.trim()).filter(Boolean)
  const isOld = line => line.toLowerCase() === String(old).toLowerCase()
  if (!names.some(isOld)) return

  await Config.saveFields({ linkableGroups: names.map(line => (isOld(line) ? name : line)).join('\n') })
})

const quietly = what => promise => promise.catch(err => Logger.error(`Could not ${what}:`, err && err.message ? err.message : err))

module.exports = {
  badge,
  isProtected,
  syncUser: uid => quietly('update linked groups')(syncUser(uid)),

  writeLinkedRanks: (data, next) => { writeLinkedRanks(data).then(() => next(), next) },
  writePlayerRanks: (data, next) => { writePlayerRanks(data).then(() => next(), next) },
  readForumRankMembers: (data, next) => { readForumRankMembers(data).then(result => next(null, result), next) },
  onLink: (id, uid) => quietly('offer linked groups to the servers')(onLink(id, uid)),
  onUnlink: (id, uid) => quietly('take back the ranks the forum gave')(onUnlink(id, uid)),
  syncRankMembers: (sid, ranks, received) => queueRankSync(sid, ranks, received),
  onServerUntrusted: sid => quietly('forget the ranks of a server that is no longer trusted')(forgetServer(sid)),
  forgetUntrustedServers: () => quietly('forget the ranks of the servers that are not trusted')(forgetUntrustedServers()),

  // Hooks.
  onGroupJoin: ({ groupNames, uid, caller }) => quietly('send a group change to the game')(onMembershipChange(groupNames, uid, true, caller)),
  onGroupLeave: ({ groupNames, uid, caller }) => quietly('send a group change to the game')(onMembershipChange(groupNames, uid, false, caller)),
  onGroupRename: ({ old, new: name }) => quietly('follow a renamed group')(onRename(old, name)),
  onGroupsDestroy: ({ groups }) => quietly('forget a deleted group')((async () => {
    for (const group of groups || []) {
      if (!(group && group.name)) continue
      await removeLink(group.name)
      await call(db.sortedSetRemove, REFUSED, group.name)
    }
  })()),

  getRefusedGroups: (data, next) => { getRefusedGroups().then(names => next(null, names), next) },
  MAX_CREATED_GROUPS,
}
