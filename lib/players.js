const { async, db, User } = require('./nodebb')
const { getUUID, getProfile, isFloodgateId, parseFormatCodes, stripFormatCodes, parseMillisecondsDuration, trimUUID } = require('./utils')
const Logger = require('./logger')

const Config = require('./config')
const { isTrustedSid, withTrustedLooks } = require('./trust')

// Profile fetches that are under way, by id. Requests for one id share one.
const fetchingProfiles = new Map()

// How long to wait before retrying a failed lookup, so a Mojang outage or
// made-up names and ids don't trigger a request on every page load.
const RETRY_AFTER_FAILURE = 60 * 1000

// At most this many failures are remembered, the oldest forgotten first.
const MAX_FAILURES = 1000

// Failed lookups, by id or name, with the time they failed.
function failureList () {
  const failures = new Map()

  return {
    has (key) {
      const time = failures.get(key)

      if (time && Date.now() - time < RETRY_AFTER_FAILURE) return true

      failures.delete(key)

      return false
    },
    add (key) {
      // Re-add it so it moves to the end (newest).
      failures.delete(key)
      failures.set(key, Date.now())

      while (failures.size > MAX_FAILURES) failures.delete(failures.keys().next().value)
    },
    delete: key => failures.delete(key),
    get size () { return failures.size },
  }
}

const failedProfiles = failureList()
const failedNames = failureList()
const recheckedNames = failureList()

// Seconds a player's Mojang profile is kept: ten minutes.
const PROFILE_EXPIRY = 60 * 10

// Fetches a player's Mojang profile and stores it. Resolves with it, or with
// null if Mojang doesn't have it or doesn't answer, or didn't a moment ago.
function refreshProfile (id) {
  if (fetchingProfiles.has(id)) return fetchingProfiles.get(id)
  if (failedProfiles.has(id)) return Promise.resolve(null)

  const fetching = new Promise(resolve => fetchProfile(id, (err, profile) => {
    if (err) failedProfiles.add(id)
    resolve(err ? null : profile)
  }))
  fetchingProfiles.set(id, fetching)
  fetching.then(() => fetchingProfiles.delete(id))

  return fetching
}

// Fetches a player's Mojang profile now, stores it, and calls back with it.
function fetchProfile (id, next) {
  getProfile(id, (err, profile) => {
    if (err || !profile) {
      Logger.verbose(`Could not get the profile of ${id}:`, err)
      return next(err || new Error(`No profile for ${id}.`))
    }

    const key = `mi:profile:${id}`
    // As JSON: Redis can't store a list in a field.
    // With its time: the forum's cache gives it after it has expired, too.
    const stored = { id: profile.id, name: profile.name, properties: JSON.stringify(profile.properties || []), time: Date.now() }

    async.series([
      async.apply(db.setObject, key, stored),
      async.apply(db.expire, key, PROFILE_EXPIRY),
    ], err => {
      if (err) Logger.error(`Could not store the profile of ${id}:`, err)
      next(null, profile)
    })
  })
}

// For the ACP's refresh button: the player's profile, fetched from Mojang
// now. {id, name}
function refreshPlayer (data, next) {
  const id = trimUUID(String((data && data.id) || '')).toLowerCase()

  if (!/^[0-9a-f]{32}$/.test(id)) return next(new Error('Not a player id.'))

  failedProfiles.delete(id)

  fetchProfile(id, (err, profile) => {
    if (err) return next(err)

    if (profile.name) db.setObjectField(`yuuid:${id}`, 'name', profile.name)

    next(null, { id, name: profile.name })
  })
}

// A stored profile, without what the database adds to it. Versions up to
// 0.9.0-alpha.1 stored the properties as a list, which Redis kept as text.
function readProfile ({ id, name, properties }) {
  try {
    if (typeof properties === 'string') properties = JSON.parse(properties)
  } catch (e) {}

  return { id, name, properties: Array.isArray(properties) ? properties : [] }
}

// The players' Mojang profiles, as stored. Pages are built from these, so
// Mojang is never waited for: a profile that is not stored is fetched in the
// background, and the player is listed meanwhile with the name the Minecraft
// server reported.
function getPlayersByUuids (uuids, next) {
  // A pocket player's data is stored under the id alone.
  const ids = uuids.map(id => String(id).replace(/^pocket:/, ''))

  async.parallel({
    profiles: async.apply(db.getObjects, ids.map(id => `mi:profile:${id}`)),
    players: async.apply(db.getObjects, ids.map(id => `yuuid:${id}`)),
    seen: next => (ids.length ? db.getObjectFields('mi:players:seen:names', ids, next) : next(null, {})),
  }, (err, stored) => {
    if (err) return next(err)

    next(null, uuids.map((id, i) => {
      const profile = stored.profiles[i]
      const isFresh = profile && !(Date.now() - profile.time >= PROFILE_EXPIRY * 1000)

      // Bedrock players have no Mojang profile.
      if (!isFresh && id === ids[i] && !isFloodgateId(id)) refreshProfile(id)
      if (profile) return readProfile(profile)

      return { id, name: (stored.players[i] && stored.players[i].name) || (stored.seen && stored.seen[ids[i]]) || '', properties: [] }
    }))
  })
}

const getPlayerByUuid = (uuid, next) => getPlayersByUuids([uuid], (err, players) => next(err, players && players[0] ? players[0] : null))

// For the public routes: one player's profile by {id} or {name}, null if there
// is no such player. Waits for Mojang only if the profile isn't stored.
// takeFetch: called before Mojang is asked about a player no server has
// reported. If it returns false, the error has `busy` set.
async function lookUpPlayer ({ id, name }, takeFetch) {
  const take = () => { if (!takeFetch()) throw Object.assign(new Error('Too many unknown players were looked up. Try again in a minute.'), { busy: true }) }
  const byName = !id

  if (byName) {
    id = await db.getObjectField(`mi:name:${name}`, 'uuid')

    if (!id) {
      const seenId = await db.getObjectField('mi:players:seen:byname', name.toLowerCase())
      // Mojang has no such name, so there is nothing to ask.
      if (!seenId && !isPlayerName(name)) return null
      if (!seenId && !failedNames.has(name)) take()

      // A player a server has reported is asked for as the server spells the
      // name, so that no other spelling of it is another question.
      const spelling = seenId && await db.getObjectField('mi:players:seen:names', seenId)
      if (seenId) name = spelling && spelling.toLowerCase() === name.toLowerCase() ? spelling : name.toLowerCase()

      // Bedrock players have no Mojang profile.
      if (!isFloodgateId(seenId)) id = await new Promise(resolve => getUuidFromName(name, (err, uuid) => resolve(err ? null : uuid)))
      id = id || seenId
      if (!id) return null
    }
  }

  const [profile, joinedName, seenName] = await Promise.all([
    db.getObject(`mi:profile:${id}`),
    db.getObjectField(`yuuid:${id}`, 'name'),
    db.getObjectField('mi:players:seen:names', id),
  ])
  const knownName = joinedName || seenName
  const isFresh = profile && !(Date.now() - profile.time >= PROFILE_EXPIRY * 1000)

  // Bedrock players have no Mojang profile.
  if (!isFresh && !isFloodgateId(id)) {
    if (!profile && !knownName && !byName && !fetchingProfiles.has(id) && !failedProfiles.has(id)) take()

    const fetching = refreshProfile(id)
    const fetched = profile ? null : await fetching
    if (fetched) return readProfile(fetched)
  }

  if (profile) return readProfile(profile)
  return knownName ? { id, name: knownName, properties: [] } : null
}

function getPlayersByUid (uid, next) {
  async.waterfall([
    async.apply(getUserUuids, uid),
    async.apply(getPlayersByUuids),
    (players, next) => {
      getUserUuid(uid, (err, uuid) => {
        for (const i in players) {
          if (players[i].id === uuid) players[i].isPrimary = true
        }
        next(null, players)
      })
    }
  ], next)
}

// Older names for the same lookups, still used below.
const getPlayerFromUuid = (uuid, next) => getPlayerByUuid(uuid, next)
const getPlayerFromName = (name, next) => getPlayerByName(name, next)
const getUuidFromUid = (uid, next) => getUserUuid(uid, next)

function getPlayerByName (name, callback) {
  async.waterfall([
    async.apply(getUuidFromName, name),
    async.apply(getPlayerFromUuid)
  ], callback)
}

function getPlayerFromUid (name, callback) {
  async.waterfall([
    async.apply(getUuidFromUid, name),
    async.apply(getPlayerFromUuid)
  ], callback)
}

function getPlayer (data, callback) {
  if (!data || !(data.id || data.name || data.uid)) return callback(new Error('No data for player lookup.'))
  if (data.id) return getPlayerFromUuid(data.id, callback)
  if (data.name) return getPlayerFromName(data.name, callback)
  if (data.uid) return getPlayerFromUid(data.uid, callback)
}

function writeOfflinePlayers (players, callback) {
  for (let id in players) {
    Logger.debug(id + ' ' + players[id].name)
  }
  callback()
}

// TODO
// Get all stored player uuids.
function getUuids (options, next) {
  const { set, min, max } = options

  db.getSortedSetRevRange(set || 'yuuid:playtime', min || 0, max || -1, next)
}

// A Minecraft name, with the prefix some Bedrock bridges put in front of it.
const isPlayerName = name => typeof name === 'string' && /^[.*]?[A-Za-z0-9_]{1,16}$/.test(name)

function getUuidFromName (name, next) {
  if (!isPlayerName(name)) return next(new Error('Not a Minecraft name.'))

  let key = `mi:name:${name}`

  // Look in the cache first.
  db.getObjectField(key, 'uuid', (err, uuid) => {
    // Return if db error or found in cache.
    if (err || uuid) return next(err, uuid)

    // Mojang recently didn't know this name, or didn't respond.
    if (failedNames.has(name)) return next(new Error(`Could not get the id of ${name}, try again later.`))

    // If not in cache, query Mojang.
    getUUID(name, (err, uuid) => {
      if (err) {
        failedNames.add(name)
        return next(err)
      }

      // Store results in the cache.
      // Sequential: on MongoDB, two concurrent upserts of a new key collide.
      db.setObjectField(key, 'uuid', uuid, () => db.expire(key, Config.getPlayerExpiry()))

      // Return the UUID.
      return next(null, uuid)
    })
  })
}

// The id of a name, asked from Mojang again if the stored one is not the
// expected id: a player may have taken a name another player had. Once a
// minute for each name, as an offline server's ids never match.
function checkUuidOfName (name, id, next) {
  getUuidFromName(name, (err, uuid) => {
    if (err || uuid === id || recheckedNames.has(name)) return next(err, uuid)

    recheckedNames.add(name)
    db.deleteObjectField(`mi:name:${name}`, 'uuid', err => (err ? next(err) : getUuidFromName(name, next)))
  })
}

function getUuidsFromUid (uid, next) { db.getSortedSetRevRange(`uid:${uid}:yuuids`, 0, -1, next) }

const getPlayerUids = (yuuid, next) => db.getSortedSetRevRange(`yuuid:${yuuid}:uids`, 0, -1, next)
const remPlayerUids = (yuuid, uid, next) => db.sortedSetRemove(`yuuid:${yuuid}:uids`, uid, next)
const addPlayerUids = (yuuid, uid, next) => db.sortedSetAdd(`yuuid:${yuuid}:uids`, uid, next)
const getPlayerUid = (yuuid, next) => db.getObjectField(`yuuid:${yuuid}`, 'uid', next)
const setPlayerUid = (yuuid, uid, next) => db.setObjectField(`yuuid:${yuuid}`, 'yuuid', yuuid, next)
const remPlayerUid = (yuuid, uid, next) => db.deleteObjectField(`yuuid:${yuuid}`, 'uid', next)

const getUserUuids = (uid, next) => db.getSortedSetRevRange(`uid:${uid}:yuuids`, 0, -1, next)
const remUserUuids = (uid, yuuid, next) => db.sortedSetRemove(`uid:${uid}:yuuids`, yuuid, next)
const addUserUuids = (uid, yuuid, next) => db.sortedSetAdd(`uid:${uid}:yuuids`, yuuid, next)
const getUserUuid = (uid, next) => db.getObjectField(`user:${uid}`, 'yuuid', next)
const setUserUuid = (uid, yuuid, next) => db.setObjectField(`user:${uid}`, 'yuuid', yuuid, next)
const remUserUuid = (uid, next) => db.deleteObjectField(`user:${uid}`, 'yuuid', next)

const getLinkedUids = (next) => db.getSortedSetRevRange('mi:uid:linked', 0, -1, next)
const getLinkedUuids = (next) => db.getSortedSetRevRange('yuuid:linked', 0, -1, next)

// Links a player to a user.
// The player becomes the user's primary player only if they have none, and
// the user becomes the player's primary user only if it has none.
async function linkAsync (yuuid, uid) {
  const now = Date.now()

  await db.sortedSetAdd('mi:uid:linked', now, uid)
  await db.sortedSetAdd(`yuuid:${yuuid}:uids`, now, uid)
  await db.sortedSetAdd('yuuid:linked', now, yuuid)
  await db.sortedSetAdd(`uid:${uid}:yuuids`, now, yuuid)

  await fixPrimaries(yuuid, uid)
  require('./users').forgetLinkedNames()

  // The servers are offered the linked groups the user is in, then the user
  // gets the linked groups the player's ranks give.
  await require('./linked-groups').onLink(yuuid, uid)
  await require('./linked-groups').syncUser(uid)

  await tellServersLinked(yuuid)
}

// Removes the link between a player and a user. Their other links stay.
async function unlinkAsync (yuuid, uid) {
  Logger.verbose(`Unlinking player ${yuuid} from user uid ${uid}`)

  await db.sortedSetRemove(`yuuid:${yuuid}:uids`, uid)
  await db.sortedSetRemove(`uid:${uid}:yuuids`, yuuid)

  // Only remove from the global linked set once nothing is left.
  if (!(await db.sortedSetCard(`uid:${uid}:yuuids`))) await db.sortedSetRemove('mi:uid:linked', uid)
  if (!(await db.sortedSetCard(`yuuid:${yuuid}:uids`))) await db.sortedSetRemove('yuuid:linked', yuuid)

  await fixPrimaries(yuuid, uid)
  require('./users').forgetLinkedNames()

  // The ranks the forum gave the player are taken back, and the user leaves
  // the linked groups only that player gave.
  await require('./linked-groups').onUnlink(yuuid, uid)

  await tellServersLinked(yuuid)
}

// Tells every server whether the player is linked now, so that one making
// players link (Require Linking) lets them play, or stops them, at once.
// Each connection of each server gets it, as with eventNotification.
//
//   eventPlayerLink  forum -> server   {id, linked}
async function tellServersLinked (yuuid) {
  try {
    const linked = (await db.sortedSetCard(`yuuid:${yuuid}:uids`)) > 0
    const { getMinecraftSocket } = require('./sockets')

    for (const sid of await db.getSortedSetRange('mi:servers', 0, -1)) {
      getMinecraftSocket({ sid }, (err, socket) => {
        if (!err) socket.emit('eventPlayerLink', { id: yuuid, linked })
      })
    }
  } catch (err) {
    Logger.error('Could not tell the servers that a player was linked or unlinked:', err)
  }
}

// Makes the stored primaries of a player and a user point at links that
// exist: kept if still linked, else the most recent link, else removed.
async function fixPrimaries (yuuid, uid) {
  const fix = async (key, field, set) => {
    const current = await db.getObjectField(key, field)

    if (current && await db.isSortedSetMember(set, current)) return

    const latest = (await db.getSortedSetRevRange(set, 0, 0))[0]

    if (latest) return db.setObjectField(key, field, latest)
    if (current) return db.deleteObjectField(key, field)
  }

  await fix(`user:${uid}`, 'yuuid', `uid:${uid}:yuuids`)
  await fix(`yuuid:${yuuid}`, 'uid', `yuuid:${yuuid}:uids`)
}

// Makes one of the user's linked players their primary player.
async function setPrimaryPlayer (yuuid, uid) {
  if (!(await db.isSortedSetMember(`uid:${uid}:yuuids`, yuuid))) throw new Error('That player is not linked to this account.')

  await db.setObjectField(`user:${uid}`, 'yuuid', yuuid)
}

// Why a player can't be linked to a user under the current settings, if at
// all: 'too-many-players', 'player-taken', or null.
async function getLinkProblem (yuuid, uid) {
  // Linking a player again changes nothing.
  if (await db.isSortedSetMember(`uid:${uid}:yuuids`, yuuid)) return null

  const max = Config.getMaxPlayersPerUser()

  if (max && await db.sortedSetCard(`uid:${uid}:yuuids`) >= max) return 'too-many-players'

  if (!Config.getAllowSharedPlayers() && (await getUidsOfPlayer(yuuid)).length) return 'player-taken'

  return null
}

// The users a player is linked to. Those whose accounts were deleted while the
// plugin was off are unlinked first.
async function getUidsOfPlayer (yuuid) {
  const uids = []

  for (const uid of await db.getSortedSetRange(`yuuid:${yuuid}:uids`, 0, -1)) {
    if (await User.exists(uid)) uids.push(uid)
    else await unlinkUserAsync(uid)
  }

  return uids
}

const link = (yuuid, uid, next) => { linkAsync(yuuid, uid).then(() => next(), next) }
const unlink = (yuuid, uid, next) => { unlinkAsync(yuuid, uid).then(() => next(), next) }

// Forgets a player: their links to users, their stored data, and that they
// were seen. A user whose primary player this was gets their next one.
async function deletePlayerAsync (id) {
  for (const uid of await db.getSortedSetRange(`yuuid:${id}:uids`, 0, -1)) await unlinkAsync(id, uid)

  await db.delete(`yuuid:${id}`)
  await db.delete(`mi:profile:${id}`)
  await db.delete(`mi:yuuid:${id}:ranks`)
  await db.delete(`mi:yuuid:${id}:granted`)
  await db.sortedSetRemove('yuuid:linked', id)
  const seenName = await db.getObjectField('mi:players:seen:names', id)
  if (seenName && await db.getObjectField('mi:players:seen:byname', seenName.toLowerCase()) === id) {
    await db.deleteObjectField('mi:players:seen:byname', seenName.toLowerCase())
  }

  await db.sortedSetRemove('mi:players:seen', id)
  await db.deleteObjectField('mi:players:seen:names', id)

  // Required here: servers.js loads this module.
  await require('./servers').forgetPlayer(id)
}

function deletePlayer (data, next) {
  if (!(data && data.id)) return next(new Error('Bad data sent to deletePlayer()'))

  deletePlayerAsync(String(data.id)).then(() => next(), next)
}

// Removes every link a user has to a player. The forum account stays.
async function unlinkUserAsync (uid) {
  for (const id of await db.getSortedSetRange(`uid:${uid}:yuuids`, 0, -1)) await unlinkAsync(id, uid)

  await db.sortedSetRemove('mi:uid:linked', uid)
}

// Links that 0.9.0-alpha.1 and older left half removed, put right once:
// unlinking one player took the user, and the player, off the lists of linked
// ones even if they had other links, deleting a player left them on, and the
// players of a deleted user stayed linked to it. Runs in the background.
const CLEANUP_KEY = 'mi:cleanup'

async function repairLinksAsync () {
  if (parseInt(await db.getObjectField(CLEANUP_KEY, 'links'), 10) >= 1) return

  const scan = async (match, pattern) => ((await db.scan({ match })) || []).map(key => (pattern.exec(key) || [])[1]).filter(Boolean)
  // Lists the member if it has links, and takes it off if it has none.
  const relist = async (list, member, links) => {
    const [newest] = await db.getSortedSetRevRange(links, 0, 0)

    if (!newest) return db.sortedSetRemove(list, member)
    if (!(await db.isSortedSetMember(list, member))) await db.sortedSetAdd(list, await db.sortedSetScore(links, newest), member)
  }

  const uids = new Set([
    ...await db.getSortedSetRange('mi:uid:linked', 0, -1),
    ...await scan('uid:*:yuuids', /^uid:(\d+):yuuids$/),
  ].map(String))

  for (const uid of uids) {
    if (!(await User.exists(uid))) await unlinkUserAsync(uid)
    else await relist('mi:uid:linked', uid, `uid:${uid}:yuuids`)
  }

  const ids = new Set([
    ...await db.getSortedSetRange('yuuid:linked', 0, -1),
    ...await scan('yuuid:*:uids', /^yuuid:(.+):uids$/),
  ])

  for (const id of ids) {
    await relist('yuuid:linked', id, `yuuid:${id}:uids`)

    // The primaries were removed with any link, too.
    for (const uid of await db.getSortedSetRange(`yuuid:${id}:uids`, 0, -1)) await fixPrimaries(id, uid)
  }

  require('./users').forgetLinkedNames()
  await db.setObjectField(CLEANUP_KEY, 'links', 1)
}

const repairLinks = next => { repairLinksAsync().then(() => next(), next) }

function unlinkUser (data, next) {
  const uid = parseInt(data && data.uid, 10)

  if (!(uid > 0)) return next(new Error('Bad data sent to unlinkUser()'))

  unlinkUserAsync(uid).then(() => next(), next)
}

// For the ACP: the players seen most recently, at most 200, with what the
// forum has stored about them, as text. Nothing is fetched from Mojang.
// [{id, name, prefix, playtime, lastonline}]
function listPlayers (data, next) {
  getPlayersSeenSince(0, (err, seen) => {
    if (err) return next(err)

    db.getObjectsFields(seen.map(player => `yuuid:${player.id}`), ['name', 'prefix', 'playtime'], (err, stored) => {
      if (err) return next(err)

      next(null, seen.map((player, i) => ({
        id: player.id,
        name: (stored[i] && stored[i].name) || player.name,
        prefix: stripFormatCodes(stored[i] && stored[i].prefix),
        playtime: stored[i] && stored[i].playtime > 0 ? parseMillisecondsDuration(Number(stored[i].playtime)) : '',
        lastonline: player.lastSeen,
      })))
    })
  })
}

const getPlayerPrefix = (uuid, next) => db.getObjectField(`yuuid:${uuid}`, 'prefix', next)

// The user's primary player, or the one they linked last. Null if none.
async function getPrimaryPlayerByUid (uid) {
  uid = parseInt(uid, 10)
  if (!(uid > 0)) return null

  const set = `uid:${uid}:yuuids`
  let id = await db.getObjectField(`user:${uid}`, 'yuuid')

  if (!id || !(await db.isSortedSetMember(set, id))) {
    id = (await db.getSortedSetRevRange(set, 0, 0))[0]
  }

  if (!id) return null

  const player = await db.getObject(`yuuid:${id}`)
  return player && (await withTrustedLooks([player]))[0]
}

// The formatted prefix of the user's primary player.
const getPrefixByUid = (uid, next) => {
  getPrimaryPlayerByUid(uid).then(
    player => next(null, player && player.prefix ? parseFormatCodes(player.prefix) : ''),
    err => next(err, '')
  )
}

// A server, or anyone with its API key, can report any number of players no
// one has heard of, and something is kept of each. So a server can add this
// many at once, as a busy one does with its first status, and then as many
// again in an hour. The others are listed as online all the same, and are
// stored once there is room.
const NEW_PLAYERS = { burst: 5000, perHour: 5000 }
const newPlayerBudgets = new Map()

// How many of `count` new players the server may add now.
function takeNewPlayers (sid, count) {
  const now = Date.now()
  const budget = newPlayerBudgets.get(String(sid)) || { left: NEW_PLAYERS.burst, at: now, warnedAt: 0 }
  newPlayerBudgets.set(String(sid), budget)

  budget.left = Math.min(NEW_PLAYERS.burst, budget.left + Math.max(0, now - budget.at) / (60 * 60 * 1000) * NEW_PLAYERS.perHour)
  budget.at = now

  const taken = Math.min(count, Math.floor(budget.left))
  budget.left -= taken

  if (taken < count && now - budget.warnedAt >= 60 * 60 * 1000) {
    budget.warnedAt = now
    Logger.warn(`Server ${sid} reports more new players than are stored in an hour. The others are stored later.`)
  }

  return taken
}

// The id a player's data is stored under.
const storedId = id => trimUUID(String(id)).replace(/^pocket:/, '').toLowerCase()

// The players of whom something may be stored: those the forum knows already,
// and as many new ones as the server may add.
async function admitPlayersAsync (sid, players) {
  if (!players.length) return []

  const ids = players.map(player => storedId(player.id))
  const [seen, linked, played] = await Promise.all([
    db.sortedSetScores('mi:players:seen', ids),
    db.sortedSetScores('yuuid:linked', ids),
    // Ids that aren't UUIDs are only listed here.
    db.sortedSetScores(`mi:server:${sid}:players:playtime`, players.map(player => String(player.id))),
  ])
  const isStored = score => score !== null && score !== undefined
  const added = new Set(ids.filter((id, i) => ![seen[i], linked[i], played[i]].some(isStored)))
  if (!added.size) return players

  const refused = new Set([...added].slice(takeNewPlayers(sid, added.size)))

  return refused.size ? players.filter((player, i) => !refused.has(ids[i])) : players
}

const admitPlayers = (sid, players, next) => { admitPlayersAsync(sid, players).then(admitted => next(null, admitted), next) }

// When players were last seen on any server.
// players: [{id, name}], as the Minecraft server reports them.
function markSeen (players, next) {
  next = typeof next === 'function' ? next : () => {}

  players = (Array.isArray(players) ? players : []).filter(player => player && typeof player.name === 'string' && /^[0-9a-fA-F]{32}$/.test(trimUUID(String(player.id || ''))))

  if (!players.length) return next()

  const ids = players.map(player => trimUUID(player.id).toLowerCase())
  const names = {}
  const byName = Object.create(null)

  players.forEach((player, i) => {
    names[ids[i]] = player.name
    // On MongoDB these two fields are the document's own, and none has a $.
    if (!/^_(id|key)$|\$/i.test(player.name)) byName[player.name.toLowerCase()] = ids[i]
  })

  // byname: the id of the player last seen with a name, so that avatars.js
  // knows the players the servers report without asking Mojang.
  async.series([
    async.apply(db.sortedSetAdd, 'mi:players:seen', ids.map(() => Date.now()), ids),
    async.apply(db.setObject, 'mi:players:seen:names', names),
    // Copied: the database takes only plain objects.
    async.apply(db.setObject, 'mi:players:seen:byname', { ...byName }),
  ], err => next(err))
}

// What a server sends of players who are online or have just quit, stored
// with the player, as their join did: only what changed, and only of players
// whose last join was on this server. A proxy with an entry of its own also
// sends the players of the servers behind it, and one who changes servers
// quits the old one after joining the new one. Nothing is taken from a server
// that isn't trusted.
// players: as cleaned by controllers-servers.js.
const PLAYER_FIELDS = ['displayName', 'prefix', 'suffix', 'primaryGroup', 'playtime']

function updatePlayers (sid, players, next) {
  const byId = new Map(players.map(player => [trimUUID(String(player.id)).replace(/^pocket:/, ''), player]))
  const ids = [...byId.keys()]
  if (!ids.length) return next()

  isTrustedSid(sid).then(trusted => (trusted ? storeChanges(sid, byId, ids, next) : next()), next)
}

function storeChanges (sid, byId, ids, next) {
  db.getObjectsFields(ids.map(id => `yuuid:${id}`), ['name', 'joinedSid', ...PLAYER_FIELDS], (err, stored) => {
    if (err) return next(err)

    const changes = []
    ids.forEach((id, i) => {
      if (!stored[i] || !stored[i].name || String(stored[i].joinedSid) !== String(sid)) return
      const player = byId.get(id)
      const changed = PLAYER_FIELDS.filter(field => {
        if (player[field] === undefined || player[field] === null || String(player[field]) === String(stored[i][field])) return false
        return field !== 'playtime' || Number(player.playtime) > 0
      })
      if (changed.length) changes.push([`yuuid:${id}`, Object.fromEntries(changed.map(field => [field, player[field]]))])
    })

    if (!changes.length) return next()
    db.setObjectBulk(changes, err => next(err))
  })
}

// The players seen at or after a time, the most recent first:
// [{id, name, lastSeen}], at most 200.
function getPlayersSeenSince (time, next) {
  db.getSortedSetRevRangeByScoreWithScores('mi:players:seen', 0, 200, '+inf', time, (err, seen) => {
    if (err) return next(err)
    if (!seen.length) return next(null, [])

    db.getObjectFields('mi:players:seen:names', seen.map(player => player.value), (err, names) => {
      if (err) return next(err)

      next(null, seen.map(player => ({
        id: player.value,
        name: (names && names[player.value]) || '',
        lastSeen: player.score,
      })))
    })
  })
}

// The names of only this many players are kept, those seen last. The database
// reads each hash as a whole, and MongoDB can't store one over 16 MB. A
// player who has joined a server also has their name in yuuid:<id>.
const MAX_SEEN_NAMES = 20000

// Replaces a hash by another. What is stored in it meanwhile is lost.
async function swapObject (key, object) {
  const temporary = `${key}:new`
  await db.delete(temporary)
  await db.setObject(temporary, object)
  await renameOver(temporary, key)
}

async function renameOver (temporary, key) {
  for (let tries = 1; ; tries++) {
    // MongoDB doesn't rename to a key that exists, and a status can store a
    // name in it at any time.
    await db.delete(key)
    try {
      return await db.rename(temporary, key)
    } catch (err) {
      if (tries === 5) throw err
    }
  }
}

// Puts the hash a forum that stopped before the rename left behind in its
// place, with what has been stored since.
async function finishSwap (key) {
  const temporary = `${key}:new`
  const left = await db.getObject(temporary)
  if (!left) return

  await db.setObject(temporary, { ...left, ...await db.getObject(key) })
  await renameOver(temporary, key)
}

// Removes the names over the limit, once there are a tenth more. The hashes
// are written again as a whole, since removing fields from a large one takes
// PostgreSQL seconds each time. Players online meanwhile are stored again with
// the next status.
async function pruneSeenNames (max = MAX_SEEN_NAMES) {
  const tooMany = object => !!object && Object.keys(object).length > max * 1.1

  await finishSwap('mi:players:seen:names')
  await finishSwap('mi:players:seen:byname')

  const names = await db.getObject('mi:players:seen:names')
  if (tooMany(names)) {
    const newest = await db.getSortedSetRevRange('mi:players:seen', 0, max - 1)
    const kept = Object.fromEntries(newest.filter(id => names[id]).map(id => [id, names[id]]))
    if (Object.keys(kept).length) await swapObject('mi:players:seen:names', kept)
  }

  // Also the names players no longer have.
  const byName = await db.getObject('mi:players:seen:byname')
  if (tooMany(byName)) {
    const current = (await db.getObject('mi:players:seen:names')) || {}
    const kept = Object.fromEntries(Object.entries(byName).filter(([name, id]) => String(current[id]).toLowerCase() === name))
    if (Object.keys(kept).length) await swapObject('mi:players:seen:byname', kept)
  }
}

// What is stored of a player who never linked is kept for this many players,
// those seen last, and for those with the most play time on each server,
// which the top lists show. The oldest of the others are removed once there
// are a tenth more. A linked player is never removed.
const MAX_PLAYERS = 100000
const KEEP_TOP_PLAYERS = 1000
const PRUNE_BATCH = 500

// Those of the ids that no user is linked to. Asks for each player's own
// links too, as older versions could leave a linked player off the list.
async function withoutLinked (ids) {
  if (!ids.length) return []

  const [listed, links, players] = await Promise.all([
    db.sortedSetScores('yuuid:linked', ids),
    db.getSortedSetsMembers(ids.map(id => `yuuid:${id}:uids`)),
    db.getObjectsFields(ids.map(id => `yuuid:${id}`), ['uid']),
  ])

  return ids.filter((id, i) => !listed[i] && !links[i].length && !(players[i] && players[i].uid))
}

// Resolves with how many players were removed.
async function prunePlayers (max = MAX_PLAYERS, keepTop = KEEP_TOP_PLAYERS) {
  const playtimeKeys = (await db.getSortedSetRange('mi:servers', 0, -1)).map(sid => `mi:server:${sid}:players:playtime`)
  const top = new Set()
  for (const key of playtimeKeys) {
    if (keepTop > 0) (await db.getSortedSetRevRange(key, 0, keepTop - 1)).forEach(id => top.add(storedId(id)))
  }

  let removed = 0
  const remove = async ids => {
    await db.deleteAll(ids.flatMap(id => [`yuuid:${id}`, `mi:profile:${id}`, `mi:yuuid:${id}:ranks`, `mi:yuuid:${id}:granted`]))
    const members = ids.flatMap(id => [id, `pocket:${id}`])
    for (const key of playtimeKeys) await db.sortedSetRemove(key, members)
    // Last: a forum that stops before this finds them again.
    await db.sortedSetRemove('mi:players:seen', ids)
    removed += ids.length
  }

  const seenCount = await db.sortedSetCard('mi:players:seen')
  let excess = seenCount > max * 1.1 ? seenCount - max : 0
  // Those passed over stay at the start of the list.
  let kept = 0

  while (excess > 0) {
    const batch = await db.getSortedSetRangeWithScores('mi:players:seen', kept, kept + Math.min(PRUNE_BATCH, excess) - 1)
    if (!batch.length) break
    excess -= batch.length

    const unlinked = await withoutLinked(batch.map(({ value }) => value).filter(id => !top.has(id)))
    // Not one who has come back meanwhile.
    const scores = new Map(batch.map(({ value, score }) => [value, score]))
    const now = unlinked.length ? await db.sortedSetScores('mi:players:seen', unlinked) : []
    const gone = unlinked.filter((id, i) => Number(now[i]) === Number(scores.get(id)))

    if (gone.length) await remove(gone)
    kept += batch.length - gone.length
  }

  // Ids that aren't UUIDs are never listed as seen. Those with the least play
  // time are removed.
  for (const key of playtimeKeys) {
    const count = await db.sortedSetCard(key)
    let over = count > max * 1.1 ? count - max : 0
    let start = 0

    while (over > 0) {
      const members = await db.getSortedSetRange(key, start, start + PRUNE_BATCH - 1)
      if (!members.length) break

      const ids = [...new Set(members.map(storedId))].filter(id => !top.has(id))
      const seen = ids.length ? await db.sortedSetScores('mi:players:seen', ids) : []
      const unlinked = new Set(await withoutLinked(ids.filter((id, i) => !seen[i])))
      const gone = members.filter(member => unlinked.has(storedId(member))).slice(0, over)

      if (gone.length) {
        await db.sortedSetRemove(key, gone)
        await remove([...new Set(gone.map(storedId))])
      }
      over -= gone.length
      start += members.length - gone.length
    }
  }

  if (removed) Logger.info(`Removed what was stored of ${removed} players who never linked and were not seen for the longest time.`)

  return removed
}

module.exports = {
  admitPlayers,
  prunePlayers,
  markSeen,
  updatePlayers,
  pruneSeenNames,
  getPlayersSeenSince,
  getPlayerByName,
  lookUpPlayer,
  checkUuidOfName,
  getPlayersByUid,
  getPrefixByUid,
  getPrimaryPlayerByUid,
  getPlayersByUuids,
  getPlayerByUuid,
  getPlayer,
  writeOfflinePlayers,
  getUuids,
  getUuidFromName,
  getUuidsFromUid,
  getLinkedUids,
  getLinkedUuids,
  link,
  unlink,
  setPrimaryPlayer,
  getLinkProblem,
  getUidsOfPlayer,
  deletePlayer,
  unlinkUser,
  repairLinks,
  listPlayers,
  refreshPlayer,
  failureList,
  // For tests.
  failedProfiles,
  failedNames,
}
