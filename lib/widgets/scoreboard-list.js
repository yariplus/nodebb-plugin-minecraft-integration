const { ensureServerAvatars } = require('../avatars')
const { getScoreboards } = require('../servers')
const { playerLabel } = require('../utils')
const { tallyShare } = require('./top-list')

function render (data, next) {
  let { sid, objective, show } = data

  show = parseInt(show)
  show = isNaN(show) ? 5 : show
  show = show > 30 ? 30 : show
  show = show < 3 ? 3 : show

  getScoreboards(sid, objective, show, (err, players) => {
    if (err) return next(err)
    // The widget is left out, or shows "No data yet."
    if (!players || !players.length) return next(new Error('No scores.'))

    ensureServerAvatars(sid, players.map(player => player.name))

    const max = Math.max(...players.map(player => Number(player.score) || 0))
    next(null, { ...data, players: players.map(player => ({ ...player, label: playerLabel(player), share: tallyShare(Number(player.score) || 0, max) })) })
  })
}

module.exports = { render }
