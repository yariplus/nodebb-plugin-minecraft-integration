const {
  getPlayerByName,
  getPlayerByUuid,
  getPlayersByUid,
  getPlayersSeenSince,
} = require('../players')

const { trimUUID } = require('../utils')

const isName = name => typeof name === 'string' && /^[.*]?[A-Za-z0-9_]{1,16}$/.test(name)

// GET players/name/:name and players/uuid/:id
// A player's Mojang profile. 404 for a name or id that can't be a player's,
// so that it is never asked of Mojang.
function player (req, res) {
  const { name } = req.params
  const id = req.params.id === undefined ? undefined : trimUUID(String(req.params.id).trim()).toLowerCase()

  if (id !== undefined ? !/^[0-9a-f]{32}$/.test(id) : !isName(name)) return res.status(404).json({ error: '[[error:not-found]]' })

  const method = id ? getPlayerByUuid : getPlayerByName

  method(id || name, (err, player) => {
    if (err || !player) return res.status(404).json({ error: '[[error:not-found]]' })

    res.render('mi/data', {data: player})
  })
}

// GET players/uid/:uid
// All players linked to the user.
function user (req, res) {
  const uid = req.params.uid

  if (!/^\d{1,10}$/.test(uid)) return res.status(404).json({ error: '[[error:not-found]]' })

  getPlayersByUid(uid, (err, players) => {
    if (err) return res.status(404).json({ error: '[[error:not-found]]' })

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
