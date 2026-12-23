// The Trusted switch of a server, in the ACP. A forum's servers may be run by
// different people, and each can report any player as online or joined. Only
// a trusted one is sent the forum notifications of its players' users, and
// only a trusted one sets what the forum shows of a player outside the
// server's own pages: the prefix and display name on posts and profiles.
// Only a trusted one can link players to forum users with "/link", and link
// its ranks to forum groups (linked-groups.js): either would let its owner
// decide who another server's player is, or who gets a rank there.
// A server saved before the switch existed is trusted.

const { db } = require('./nodebb')

const isServerTrusted = config => !config || String(config.trusted) !== '0'

// The ids of the trusted servers among these.
async function getTrustedSids (sids) {
  if (!sids.length) return []
  const configs = await db.getObjectsFields(sids.map(sid => `mi:server:${sid}:config`), ['trusted'])
  return sids.filter((sid, i) => isServerTrusted(configs[i]))
}

const isTrustedSid = async sid => (await getTrustedSids([sid])).length > 0

// Stored players, as hashes with their joinedSid, without the prefix and
// display name of those who last joined a server that isn't trusted any more.
async function withTrustedLooks (players) {
  const sidOf = player => (player && player.joinedSid !== undefined && player.joinedSid !== null ? String(player.joinedSid) : null)
  const sids = [...new Set(players.map(sidOf).filter(sid => sid !== null))]
  const trusted = new Set(await getTrustedSids(sids))

  return players.map(player => {
    const sid = sidOf(player)
    return sid === null || trusted.has(sid) ? player : { ...player, prefix: '', displayName: '' }
  })
}

module.exports = { isServerTrusted, getTrustedSids, isTrustedSid, withTrustedLooks }
