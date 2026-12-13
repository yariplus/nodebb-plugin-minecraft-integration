const {
  getPlayerByName,
  getPlayerByUuid,
  getPlayersByUid,
} = require('../players')

// Single UUID or Name
function player (req, res) {
  let { id, name } = req.params

  let method = id ? getPlayerByUuid : getPlayerByName
  let data = id ? id : name

  method(data, (err, player) => {
    if (err) return res.status(404).end()

    res.render('mi/data', {data: player})
  })
}

// All players linked to user UID
function user (req, res) {
  let uid = req.params.uid

  getPlayersByUid(uid, (err, players) => {
    if (err) return res.status(404).end()

    res.render('mi/data', {data: players})
  })
}

module.exports = {
  player,
  user,
}
