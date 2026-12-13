// Ranks Model

// TODO: Move to servers

const { async, db } = require('./nodebb')

function getServerRanks (sid, next) {
  db.getSortedSetRange(`mi:server:${sid}:ranks`, 0, -1, (err, ranks) => {
    if (err) return next(err)

    next(err, ranks.map(rank => { return { name: rank } }))
  })
}

function getRankMembers (sid, rank, page, count, callback) {
  const key = `mi:server:${sid}:rank:${rank}:members`

  if (typeof page === 'function') {
    callback = page
    page = 0
    count = 10000000
  }

  db.getSortedSetRangeByLex(key, '-', '+', page * count, count, callback)
}

// Set all ranks on a server.
function setRanks (sid, ranks, callback) {
  if (!(parseInt(sid, 10) >= 0)) return callback(new Error('No sid.'))
  if (!ranks) return callback(new Error('No ranks were submitted.'))

  const key = `mi:server:${sid}:ranks`

  async.waterfall([
    next => db.delete(key, err => next(err)),
    // One at a time: on MongoDB, concurrent upserts of a new key collide.
    next => async.eachSeries(ranks, (rank, next) => {
      db.sortedSetAdd(key, parseInt(rank.rank, 10) || 0, rank.name, err => next(err))
    }, next),
  ], (err) => {
    callback(err)
  })
}

function setRank (rid, rank, callback) {
  // db.setObject(`mi:rank:${rid}`, rank, callback)
}

function setServerRank (sid, rankObj, callback) {
  if (!rankObj.name) return callback(new Error('setServerRank(): Invalid Server Rank name.'))
  async.parallel([
    async.apply(db.setAdd, `mi:server:${sid}:ranks`, rankObj.name),
    async.apply(db.setObject, `mi:server:${sid}:rank:${rankObj.name}`, rankObj)
  ], callback)
}

function getServerRank (sid, rankName, callback) {
  db.getObject(`mi:server:${sid}:rank:${rankName}`, callback)
}

function getServerRankPrefix (sid, rankName, callback) {
  db.getObjectField(`mi:server:${sid}:rank:${rankName}`, 'prefix', callback)
}

function getServerRankRank (sid, rankName, callback) {
  db.getObjectField(`mi:server:${sid}:rank:${rankName}`, 'prefix', callback)
}

function getRanksWithMembers (sid, callback) {
  getServerRanks(sid, (err, ranks) => {
    if (err) return callback(err)

    async.map(ranks, (rank, next) => {
      getRankMembers(sid, rank.name, (err, members) => {
        if (err) return next(err)

        // Members are stored as "id:name".
        next(null, {
          name: rank.name,
          members: members.map(member => {
            const [id, name] = member.split(':')
            return { id, name }
          })
        })
      })
    }, callback)
  })
}

// Replaces the ranks of a server and their members.
// ranks: [{name, rank, members: [{id, name}]}], already checked by the caller.
function setRanksWithMembers (sid, ranks, callback) {
  if (!(parseInt(sid, 10) >= 0)) return callback(new Error('No sid.'))
  if (!ranks) return callback(new Error('No ranks were submitted.'))

  const membersKey = name => `mi:server:${sid}:rank:${name}:members`

  async.waterfall([
    // The members of ranks that are about to go, or to be replaced.
    async.apply(getServerRanks, sid),
    (old, next) => db.deleteAll(old.map(rank => membersKey(rank.name)), err => next(err)),
    async.apply(setRanks, sid, ranks),
    next => async.eachSeries(ranks, (rank, next) => {
      const members = rank.members.map(member => `${member.id}:${member.name}`)

      if (!members.length) return next()

      db.sortedSetAdd(membersKey(rank.name), members.map(() => 0), members, err => next(err))
    }, next),
  ], err => callback(err))
}

module.exports = {
  getServerRanks,
  getRankMembers,
  setRanks,
  setRank,
  setServerRank,
  getServerRank,
  getServerRankPrefix,
  getServerRankRank,
  getRanksWithMembers,
  setRanksWithMembers,
}
