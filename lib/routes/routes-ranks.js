// Ranks routes

const { addServerPageRoute, addWriteRoute } = require('./routes-helpers')

const { renderRanks, writeRanks, writeRanksWithMembers } = require('../controllers/controllers-ranks')

module.exports = function () {
  addServerPageRoute('ranks', renderRanks)

  // The event names are the ones the Minecraft plugin sends.
  addWriteRoute('sid/ranks', 'ranks', writeRanks)
  addWriteRoute('sid/ranks-with-members', 'ranksWithMembers', writeRanksWithMembers)
}
