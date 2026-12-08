// Ranks Controller

const { getRanks, getRanksWithMembers } = require('../ranks')

function renderRanks (req, res) {
  getRanksWithMembers(req.sid || '0', (err, ranks) => {
    res.render('minecraft-integration/ranks', {ranks: ranks})
  })
}

function writeRanks (data, callback) {
  setRanks(data.sid, data.ranks, err => {
    if (err) console.log(err)
    callback(err)
  })
}

function writeRanksWithMembers (data, callback) {
  console.log('Got writeRanksWithMembers()')
  console.log(data)
  setRanksWithMembers(data.sid, data.ranks, err => {
    if (err) console.log(err)
    callback(err)
  })
}

module.exports = { renderRanks, writeRanks, writeRanksWithMembers }
