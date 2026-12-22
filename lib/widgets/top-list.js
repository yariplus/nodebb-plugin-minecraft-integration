const { ensureServerAvatars } = require('../avatars')
const { getTopPlayersByPlaytimes } = require('../servers')
const { playerLabel } = require('../utils')

function render (data, next) {
  let { sid, stat, show } = data

  show = parseInt(show)
  show = isNaN(show) ? 5 : show
  show = show > 30 ? 30 : show
  show = show < 3 ? 3 : show

  getTopPlayersByPlaytimes(sid, show, (err, players) => {
    if (err) return next(err)
    if (!players) players = []

    ensureServerAvatars(sid, players.map(player => player.name))

    next(null, { ...data, players: players.map(player => ({ ...player, label: playerLabel(player) })) })
  })
}

module.exports = { render }
