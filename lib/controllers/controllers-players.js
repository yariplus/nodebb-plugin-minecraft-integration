const {
  lookUpPlayer,
  getPlayersByUid,
  getPlayersSeenSince,
} = require('../players')

const { takeUnknownFetch } = require('../avatars')

const Logger = require('../logger')
const { trimUUID } = require('../utils')

const isName = name => typeof name === 'string' && /^[.*]?[A-Za-z0-9_]{1,16}$/.test(name)

// GET players/name/:name and players/uuid/:id
// A player's Mojang profile. Returns 404 for an invalid name or id without
// querying Mojang, and 429 when too many made-up ones were asked for.
function player (req, res) {
  const { name } = req.params
  const id = req.params.id === undefined ? undefined : trimUUID(String(req.params.id).trim()).toLowerCase()

  if (id !== undefined ? !/^[0-9a-f]{32}$/.test(id) : !isName(name)) return res.status(404).json({ error: '[[error:not-found]]' })

  lookUpPlayer(id ? { id } : { name }, () => takeUnknownFetch('lookup')).then(player => {
    if (!player) return res.status(404).json({ error: '[[error:not-found]]' })

    res.render('mi/data', {data: player})
  }, err => {
    if (err.busy) return res.status(429).json({ error: err.message })

    Logger.error('Could not look up a player:', err)
    res.status(500).json({ error: '[[error:internal-error]]' })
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
