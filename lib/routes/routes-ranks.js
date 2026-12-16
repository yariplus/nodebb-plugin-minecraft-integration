// Ranks routes

const { addServerPageRoute, addWriteRoute } = require('./routes-helpers')

const { renderRanks, writeRanks, writeRanksWithMembers } = require('../controllers/controllers-ranks')
const LinkedGroups = require('../linked-groups')

module.exports = function () {
  addServerPageRoute('ranks', renderRanks)

  // The event names are the ones the Minecraft plugin sends.
  addWriteRoute('sid/ranks', 'ranks', writeRanks)
  addWriteRoute('sid/ranks-with-members', 'ranksWithMembers', writeRanksWithMembers)

  // Linked groups: lib/linked-groups.js.
  addWriteRoute('sid/linked-ranks', 'linkedRanks', LinkedGroups.writeLinkedRanks)
  addWriteRoute('sid/player-ranks', 'playerRanks', LinkedGroups.writePlayerRanks)
  // Only reads, but answers only the server the key belongs to.
  addWriteRoute('sid/forum-rank-members', 'forumRankMembers', LinkedGroups.readForumRankMembers)
}
