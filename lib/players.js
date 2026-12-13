const { async, db } = require('./nodebb')
const { getUUID, getProfile, parseFormatCodes, trimUUID } = require('./utils')
const Logger = require('./logger')

const Config = require('./config')

function getPlayersByUuids (uuids, next) {
  let keys = uuids.map(id => `mi:profile:${id}`)

  // TODO
  function addFormattedPrefix (players, next) {
    players.map(player => {
      player.prefix = parseFormatCodes(player.prefix)
      return player
    })

    next(null, players)
  }

  async.waterfall([
    async.apply(db.getObjects, keys),
    (profiles, next) => {
      async.eachOf(profiles, (profile, i, next) => {
        if (profile) return next(null, profile)

        let id = uuids[i]

        getProfile(id, (err, profile) => {
          if (err) return next(err)

          db.setObject(keys[i], profile, () => {
            db.expire(keys[i], 60 * 10, () => { // Ten minutes.
              profiles[i] = profile
              next()
            })
          })
        })
      }, err => {
        next(err, profiles)
      })
    }
  ], next)
}

const getPlayerByUuid = (uuid, next) => getPlayersByUuids([uuid], (err, players) => next(err, players && players[0] ? players[0] : null))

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

function renderPlayers (req, res) {
  res.render('minecraft-integration/players', {})
}

// TODO
// Get all stored player uuids.
function getUuids (options, next) {
  const { set, min, max } = options

  db.getSortedSetRevRange(set || 'yuuid:playtime', min || 0, max || -1, next)
}

function getUuidFromName (name, next) {
  let key = `mi:name:${name}`

  // Look in the cache first.
  db.getObjectField(key, 'uuid', (err, uuid) => {
    // Return if db error or found in cache.
    if (err || uuid) return next(err, uuid)

    // If not in cache, query Mojang.
    getUUID(name, (err, uuid) => {
      // Return if db error.
      if (err) return next(err)

      // Store results in the cache.
      // Sequential: on MongoDB, two concurrent upserts of a new key collide.
      db.setObjectField(key, 'uuid', uuid, () => db.expire(key, Config.getPlayerExpiry()))

      // Return the UUID.
      return next(null, uuid)
    })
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

// Add link to sortedsets and set primary.
function link (yuuid, uid, next) {
  async.parallel([
    async.apply(db.sortedSetAdd, 'mi:uid:linked', Date.now(), uid),
    async.apply(db.sortedSetAdd, `yuuid:${yuuid}:uids`, Date.now(), uid),
    async.apply(db.sortedSetAdd, 'yuuid:linked', Date.now(), yuuid),
    async.apply(db.sortedSetAdd, `uid:${uid}:yuuids`, Date.now(), yuuid),
    async.apply(db.setObjectField, `yuuid:${yuuid}`, 'uid', uid),
    async.apply(db.setObjectField, `user:${uid}`, 'yuuid', yuuid),
  ], next)
}

function unlink (yuuid, uid, next) {
  Logger.verbose(`Unlinking player ${yuuid} from user uid ${uid}`)

  // TODO: Reset primaries when unlinking.
  async.parallel([
    async.apply(db.sortedSetRemove, 'mi:uid:linked', uid),
    async.apply(db.sortedSetRemove, `yuuid:${yuuid}:uids`, uid),
    async.apply(db.sortedSetRemove, 'yuuid:linked', yuuid),
    async.apply(db.sortedSetRemove, `uid:${uid}:yuuids`, yuuid),
    async.apply(db.deleteObjectField, `yuuid:${yuuid}`, 'uid'),
    async.apply(db.deleteObjectField, `user:${uid}`, 'yuuid'),
  ], next)
}

function deletePlayer (data, next) {
  if (!(data && data.id)) return next(new Error('Bad data sent to deletePlayer()'))

  const id = data.id

  async.parallel([
    async.apply(db.delete, `yuuid:${id}`),
    // async.apply(db.deleteObjectField, 'yuuid:' + id,  'uid'),
    async.apply(db.sortedSetRemove, 'yuuids:linked', id),
    next => {
      db.getSortedSetRange(`yuuid:${id}:uids`, 0, -1, (err, uids) => {
        async.each(uids, (uid, next) => {
          async.parallel([
            async.apply(db.sortedSetRemove, `yuuid:${id}:uids`, uid),
            async.apply(db.sortedSetRemove, `uid:${uid}:yuuids`, id)
          ], next)
        }, next)
      })
    }
  ], next)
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

  return id ? await db.getObject(`yuuid:${id}`) : null
}

// The formatted prefix of the user's primary player.
const getPrefixByUid = (uid, next) => {
  getPrimaryPlayerByUid(uid).then(
    player => next(null, player && player.prefix ? parseFormatCodes(player.prefix) : ''),
    err => next(err, '')
  )
}

// When players were last seen on any server.
// players: [{id, name}], as the Minecraft server reports them.
function markSeen (players, next) {
  next = typeof next === 'function' ? next : () => {}

  players = (Array.isArray(players) ? players : []).filter(player => player && typeof player.name === 'string' && /^[0-9a-fA-F]{32}$/.test(trimUUID(String(player.id || ''))))

  if (!players.length) return next()

  const ids = players.map(player => trimUUID(player.id).toLowerCase())
  const names = {}

  players.forEach((player, i) => { names[ids[i]] = player.name })

  async.series([
    async.apply(db.sortedSetAdd, 'mi:players:seen', ids.map(() => Date.now()), ids),
    async.apply(db.setObject, 'mi:players:seen:names', names),
  ], err => next(err))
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

module.exports = {
  markSeen,
  getPlayersSeenSince,
  getPlayerByName,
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
  deletePlayer,
}
