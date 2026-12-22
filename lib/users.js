// Users Model
// Methods related to forum users.

const { async, db, User } = require('./nodebb')

const {
  getPrefixByUid,
  getUuidsFromUid,
} = require('./players')

const { trimUUID } = require('./utils')

const USER_FIELDS = ['uid', 'username', 'userslug', 'picture']

// Users with a linked player, the most recently linked first:
// [{uid, username, userslug, picture, players: [{id, name, isPrimary}]}]
// Reads only what the forum has stored. Nothing is fetched from Mojang.
function getLinkedUsers (options, next) {
  options = options || {}

  const start = parseInt(options.start, 10) > 0 ? parseInt(options.start, 10) : 0
  const count = parseInt(options.count, 10) > 0 ? Math.min(parseInt(options.count, 10), 100) : 50

  db.getSortedSetRevRange('mi:uid:linked', start, start + count - 1, (err, uids) => {
    if (err) return next(err)

    User.getUsersFields(uids, USER_FIELDS.concat('yuuid'), (err, usersData) => {
      if (err) return next(err)

      // A deleted user leaves its uid in the list. NodeBB answers for it
      // with uid 0, as a former user.
      async.map(usersData.filter(userData => userData && parseInt(userData.uid, 10) > 0 && userData.username), (userData, next) => {
        getUuidsFromUid(userData.uid, (err, uuids) => {
          if (err) return next(err)

          db.getObjectsFields(uuids.map(id => `yuuid:${id}`), ['name'], (err, players) => {
            if (err) return next(err)

            const primary = userData.yuuid
            delete userData.yuuid

            userData.players = uuids.map((id, i) => ({
              id,
              name: (players[i] && players[i].name) || '',
              isPrimary: id === primary,
            }))

            next(null, userData)
          })
        })
      }, next)
    })
  })
}

// The linked players by name, lower case, to the id of the one linked most
// recently: read from the database at most once a minute in each process,
// as each lookup would otherwise read every linked player. A name the forum
// does not know is not looked up at Mojang, so that this cannot be used to
// send requests there.
const NAMES_TTL = 60 * 1000
let linkedNames = null

function getLinkedNames (next) {
  if (linkedNames && Date.now() - linkedNames.at < NAMES_TTL) {
    if (linkedNames.map) return next(null, linkedNames.map)
    return linkedNames.waiting.push(next)
  }

  const reading = linkedNames = { at: Date.now(), map: null, waiting: [next] }
  const done = (err, map) => {
    if (err && linkedNames === reading) linkedNames = null
    if (!err) reading.map = map
    reading.waiting.forEach(next => next(err, map))
    reading.waiting = []
  }

  db.getSortedSetRevRange('yuuid:linked', 0, -1, (err, uuids) => {
    if (err) return done(err)

    db.getObjectsFields(uuids.map(id => `yuuid:${id}`), ['name'], (err, players) => {
      if (err) return done(err)

      const map = new Map()
      players.forEach((player, i) => {
        const name = player && player.name ? String(player.name).toLowerCase() : ''
        if (name && !map.has(name)) map.set(name, uuids[i])
      })

      done(null, map)
    })
  })
}

// A player was linked or unlinked: the next lookup reads the names again.
function forgetLinkedNames () {
  linkedNames = null
}

// Get the forum user of the player with this name: the user who has it as
// their primary player, or else the user who linked it most recently.
function getUserFromName (name, next) {
  getLinkedNames((err, names) => {
    if (err) return next(err)

    const id = names.get(String(name).toLowerCase())
    if (!id) return next()

    getUserFromUuid(id, next)
  })
}

function getUserFromUuid (id, next) {
  async.parallel({
    primary: async.apply(db.getObjectField, `yuuid:${id}`, 'uid'),
    linked: async.apply(db.getSortedSetRevRange, `yuuid:${id}:uids`, 0, 0),
  }, (err, results) => {
    if (err) return next(err)

    // The primary uid is only trusted while that link still exists.
    const uid = results.linked && results.linked.length ? results.linked[0] : null
    if (!uid) return next()

    db.isSortedSetMember(`yuuid:${id}:uids`, results.primary || 0, (err, isLinked) => {
      if (err) return next(err)

      User.getUserFields(isLinked ? results.primary : uid, USER_FIELDS, (err, userData) => {
        // A deleted user comes back with uid 0.
        next(err, userData && parseInt(userData.uid, 10) > 0 && userData.username ? userData : null)
      })
    })
  })
}

// The forum users of many players, for the links on a page's avatars:
// {[id]: {username, userslug}}, without the players who are not linked.
function getUsersFromUuids (ids, next) {
  // A pocket player's links are stored under the id alone.
  const keys = ids.map(id => trimUUID(id.replace(/^pocket:/, '')))
  const found = {}

  async.parallel({
    players: async.apply(db.getObjectsFields, keys.map(key => `yuuid:${key}`), ['uid']),
    linked: async.apply(db.getSortedSetsMembers, keys.map(key => `yuuid:${key}:uids`)),
  }, (err, { players, linked } = {}) => {
    if (err) return next(err)

    // As getUserFromUuid: the primary user while that link still exists, or
    // else the one linked last.
    const uids = keys.map((key, i) => {
      const members = (linked[i] || []).map(String)
      const primary = String((players[i] && players[i].uid) || '')
      return members.includes(primary) ? primary : members[members.length - 1]
    })
    const wanted = [...new Set(uids.filter(Boolean))]
    if (!wanted.length) return next(null, found)

    User.getUsersFields(wanted, ['uid', 'username', 'userslug'], (err, users) => {
      if (err) return next(err)

      const byUid = new Map()
      users.forEach(user => { if (user && parseInt(user.uid, 10) > 0 && user.userslug) byUid.set(String(user.uid), { username: user.username, userslug: user.userslug }) })
      ids.forEach((id, i) => { if (byUid.has(uids[i])) found[id] = byUid.get(uids[i]) })
      next(null, found)
    })
  })
}

// Get the prefix from a user's primary linked player.
function getUserPrefix (data, next) {
  if (!(data && data.uid)) return next(new Error('Invalid params sent to API.getUserPrefix'))

  getPrefixByUid(data.uid, next)
}

module.exports = {
  getLinkedUsers,
  getUserFromName,
  getUserFromUuid,
  getUsersFromUuids,
  forgetLinkedNames,
  getUserPrefix,
}
