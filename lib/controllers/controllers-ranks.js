// Ranks Controller

const { getRanksWithMembers, setRanks, setRanksWithMembers } = require('../ranks')
const { ensureServerAvatars } = require('../avatars')
const { getServerConfig } = require('../servers')
const { trimUUID, escapeHTML, clip, isReportedName } = require('../utils')

const MAX_RANKS = 200
const MAX_MEMBERS = 10000

// GET sid/:sid/ranks
// The ranks (permission groups) of a server, with their members.
function renderRanks (req, res, next) {
  const sid = parseInt(req.params.sid, 10)
  if (isNaN(sid)) return next()

  getServerConfig(sid, (err, config) => {
    // No such server.
    if (err || !config) return next()

    getRanksWithMembers(sid, (err, ranks) => {
      ranks = err ? [] : ranks

      ensureServerAvatars(sid, ranks.flatMap(rank => rank.members.map(member => member.name)))

      // Names are validated on save, but escape them for the page anyway.
      ranks.forEach(rank => {
        rank.name = escapeHTML(rank.name)
        rank.members.forEach(member => { member.name = escapeHTML(member.name || '') })
        rank.memberCount = rank.members.length
      })

      res.render('minecraft-integration/ranks', {
        title: 'Server Groups',
        sid,
        hasRanks: ranks.length > 0,
        ranks,
        data: ranks,
      })
    })
  })
}

// What the Minecraft server sent, reduced to what is stored.
// Ranks with names that could not be real are left out, and members with such
// ids. A member goes by the id: one with an odd name is kept without the name,
// as a linked player left out here would be taken out of the rank's group.
function cleanRanks (ranks) {
  if (!Array.isArray(ranks)) return null

  return ranks.slice(0, MAX_RANKS).filter(rank => rank && typeof rank.name === 'string' && /^[A-Za-z0-9_. -]{1,64}$/.test(rank.name)).map(rank => ({
    name: rank.name,
    rank: parseInt(rank.rank, 10) || 0,
    linked: rank.linked === true,
    prefix: typeof rank.prefix === 'string' ? clip(rank.prefix, 256) : '',
    // More members than are kept: the list is not every member.
    truncated: Array.isArray(rank.members) && rank.members.length > MAX_MEMBERS,
    members: (Array.isArray(rank.members) ? rank.members : []).slice(0, MAX_MEMBERS).filter(member => member && typeof member.id === 'string').map(member => ({
      id: trimUUID(member.id),
      name: isReportedName(member.name) ? member.name : '',
    })).filter(member => /^[0-9a-fA-F]{32}$/.test(member.id)),
  }))
}

// The "ranks" event: the ranks of a server, without members.
function writeRanks (data, callback) {
  const ranks = cleanRanks(data && data.ranks)
  if (!ranks) return callback(new Error('No ranks were submitted.'))

  setRanks(data.sid, ranks, err => callback(err))
}

// The "ranksWithMembers" event, sent by "/nodebb syncgroups".
function writeRanksWithMembers (data, callback) {
  const received = Date.now()
  const ranks = cleanRanks(data && data.ranks)
  if (!ranks) return callback(new Error('No ranks were submitted.'))

  setRanksWithMembers(data.sid, ranks, err => {
    if (err) return callback(err)

    // Also syncs players in linked ranks who are offline.
    require('../linked-groups').syncRankMembers(data.sid, ranks, received).then(() => callback(), callback)
  })
}

module.exports = { renderRanks, writeRanks, writeRanksWithMembers }
