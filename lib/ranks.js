// Ranks Model

// TODO: Move to servers

const { Groups, db } = require('./nodebb')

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
  if (!(parseInt(sid, 10) >= 0)) callback(new Error('No sid.'))
  if (!ranks) return callback(new Error('No ranks were submitted.'))

  const key = `mi:server:${sid}:ranks`

  async.waterfall([
    async.apply(db.delete, key),
    async.apply(async.each, ranks, (rank, next) => {
      db.sortedSetAdd(key, rank.rank || 0, rank.name, next)
    })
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

function addRankGroup (callback) {
  db.getSortedSetRange('mi:groups:rank', 0, -1, callback)
}

function setRankGroup (group, callback) {
  // db.getSortedSetRange(`group:${group}`)
  // db.setObjectField(`mi:rank:${rid}`, 'group', group, callback)
  callback()
}

function deleteRankGroup (group, callback) {
  callback()
}

function syncRankGroup (rankName) {
  db.getRankGroup(rankName, (err, groupName) => {
    if (err) return

    if (!groupName) {
      Groups.exists(rankName, (err, exists) => {
        if (err) return

        // If the group doesn't already exist
        if (!exists) {
          db.createRankGroup(rankName)
        } else {
        }
      })
    }
  })
}

function getRanksWithMembers (sid, callback) {
  const key = `mi:server:${sid}:ranks`

  if (typeof page === 'function') {
    callback = page
    page = 0
    count = 10000000
  }

  let data = []

  async.waterfall([
    async.apply(getRanks, sid),
    (ranks, next) => {
      async.each(ranks, (rank, next) => {
        getRankMembers(sid, rank, page, count, (err, members) => {
          if (err) return next(err)
          data.push({
            name: rank,
            members: members.map(member => { return { id: member } })
          })
          next()
        })
      }, next)
    }
  ], (err) => {
    callback(err, data)
  })
}

function setRanksWithMembers (sid, ranks, callback) {
  if (!(parseInt(sid, 10) >= 0)) callback(new Error('No sid.'))
  if (!ranks) return callback(new Error('No ranks were submitted.'))

  // TODO: assert params
  async.waterfall([
    async.apply(setRanks, sid, ranks),
    async.apply(async.each, ranks, (rank, next) => {
      const key = `mi:server:${sid}:rank:${rank.name}:members`

      db.delete(key, () => {
        async.each(rank.members, (member, next) => {
          db.sortedSetAdd(key, 0, `${member.id}:${member.name}`, next)
        }, next)
      })
    })
  ], callback)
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
  addRankGroup,
  setRankGroup,
  deleteRankGroup,
  syncRankGroup,
  getRanksWithMembers,
  setRanksWithMembers,
}
