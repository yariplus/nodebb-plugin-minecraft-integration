const { ensureServerAvatars } = require('../avatars')
const { getTopPlayersByPlaytimes } = require('../servers')
const { playerLabel, formatPlaytime } = require('../utils')

// How long a player's bar is, in percent of the highest score's.
const tallyShare = (score, max) => (max > 0 ? Math.round(Math.max(0, score) / max * 1000) / 10 : 0)

function render (data, next) {
  let { sid, stat, show } = data

  show = parseInt(show)
  show = isNaN(show) ? 5 : show
  show = show > 30 ? 30 : show
  show = show < 3 ? 3 : show

  getTopPlayersByPlaytimes(sid, show, (err, players) => {
    if (err) return next(err)
    // The widget is left out, or shows "No data yet."
    if (!players || !players.length) return next(new Error('No playtime.'))

    ensureServerAvatars(sid, players.map(player => player.name))

    const max = Math.max(...players.map(player => player.score))
    next(null, {
      ...data,
      players: players.map(player => ({
        ...player,
        label: playerLabel(player),
        scoreHuman: formatPlaytime(player.score, data.lang),
        share: tallyShare(player.score, max),
      })),
    })
  })
}

module.exports = { render, tallyShare }
