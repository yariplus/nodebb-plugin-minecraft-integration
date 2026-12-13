// Ranks Controller

const { getRanksWithMembers, setRanks, setRanksWithMembers } = require('../ranks')

function renderRanks (req, res) {
  getRanksWithMembers(req.sid || '0', (err, ranks) => {
    res.render('minecraft-integration/ranks', {ranks: err ? [] : ranks})
  })
}

function writeRanks (data, callback) {
  setRanks(data.sid, data.ranks, err => {
    if (err) console.log(err)
    callback(err)
  })
}

function writeRanksWithMembers (data, callback) {
  setRanksWithMembers(data.sid, data.ranks, err => {
    if (err) console.log(err)
    callback(err)
  })
}

module.exports = { renderRanks, writeRanks, writeRanksWithMembers }
