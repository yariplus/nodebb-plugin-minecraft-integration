const {
  getPlayerByName,
  getPlayerByUuid,
  getPlayersByUid,
  getPlayersSeenSince,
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

// GET players/seen/:time
// The players seen on a server at or after :time, a time in milliseconds.
function seen (req, res) {
  const time = req.params.time

  if (!/^\d{1,16}$/.test(time)) return res.status(400).json({ error: '[[error:invalid-data]]' })

  getPlayersSeenSince(parseInt(time, 10), (err, players) => {
    if (err) return res.status(500).json({ error: err.message })

    res.render('mi/data', { data: players })
  })
}

module.exports = {
  seen,
  player,
  user,
}
