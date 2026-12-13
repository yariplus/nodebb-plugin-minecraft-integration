// Users Model
// Methods related to forum users.

const { async, db, User } = require('./nodebb')

const {
  getPlayerByName,
  getPlayersByUuids,
  getPrefixByUid,
  getUuidsFromUid,
} = require('./players')

// Get all users with a linked player.
function getLinkedUsers (options, next) {
  const fields = ['uid', 'username', 'yuuid', 'picture']

  if (options && Array.isArray(options.fields)) {
    options.fields.filter(field => typeof field === 'string').forEach(field => fields.push(field))
  }

  db.getSortedSetRevRange('mi:uid:linked', 0, -1, (err, uids) => {
    if (err) return next(err)

    User.getUsersFields(uids, fields, (err, usersData) => {
      if (err) return next(err)

      async.map(usersData, (userData, next) => {
        getUuidsFromUid(userData.uid, (err, uuids) => {
          if (err || !uuids || !uuids.length) return next(null, userData) // TODO: Remove from sortedset if links are missing from db.

          getPlayersByUuids(uuids, (err, players) => {
            userData.players = (err || !players ? [] : players).filter(Boolean).map(player => {
              if (player.id === userData.yuuid) player.isPrimary = true
              return player
            })

            next(null, userData)
          })
        })
      }, next)
    })
  })
}

// Get the primary linked user of the player with this name.
function getUserFromName (name, next) {
  getPlayerByName(name, (err, player) => {
    if (err || !player || !player.id) return next(err)

    getUserFromUuid(player.id, next)
  })
}

// Get the primary user of the UUID.
function getUserFromUuid (id, next) {
  db.getObjectField(`yuuid:${id}`, 'uid', (err, uid) => {
    if (err || !uid) return next(err)

    User.getUserData(uid, next)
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
