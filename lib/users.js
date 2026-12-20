// Users Model
// Methods related to forum users.

const { async, db, User } = require('./nodebb')

const {
  getPrefixByUid,
  getUuidsFromUid,
} = require('./players')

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

// Get the forum user of the player with this name: the user who has it as
// their primary player, or else the user who linked it most recently.
function getUserFromName (name, next) {
  // The names stored with the linked players. A name the forum does not
  // know is not looked up at Mojang, so that this cannot be used to send
  // requests there.
  db.getSortedSetRevRange('yuuid:linked', 0, -1, (err, uuids) => {
    if (err) return next(err)

    db.getObjectsFields(uuids.map(id => `yuuid:${id}`), ['name'], (err, players) => {
      if (err) return next(err)

      const lower = String(name).toLowerCase()
      const i = players.findIndex(player => player && String(player.name || '').toLowerCase() === lower)

      if (i === -1) return next()

      getUserFromUuid(uuids[i], next)
    })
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

// Get the prefix from a user's primary linked player.
function getUserPrefix (data, next) {
  if (!(data && data.uid)) return next(new Error('Invalid params sent to API.getUserPrefix'))

  getPrefixByUid(data.uid, next)
}

module.exports = {
  getLinkedUsers,
  getUserFromName,
  getUserFromUuid,
  getUserPrefix,
}
