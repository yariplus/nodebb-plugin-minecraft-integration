// The players who have played longest on a server, as a bar chart.

const { getTopPlayersByPlaytimes } = require('../servers')
const { barChart } = require('../charts')
const { playerLabel, formatPlaytime } = require('../utils')

function render (widget, callback) {
  let show = parseInt(widget.showTopPlayers, 10)
  show = show >= 1 && show <= 30 ? show : 10

  getTopPlayersByPlaytimes(widget.sid, show, (err, players) => {
    if (err) return callback(err)

    const chart = barChart({
      items: (players || []).slice(0, show).map(player => ({
        label: playerLabel(player),
        value: player.score,
        valueLabel: formatPlaytime(player.score, widget.lang),
        shortLabel: formatPlaytime(player.score, widget.lang, true),
      })),
      from: widget.colorStart,
      to: widget.colorEnd,
      title: 'Top players by time played',
      unit: 'Time played',
    })

    // No playtime yet: the widget is left out, or shows "No data yet."
    if (!chart) return callback(new Error('No playtime.'))

    widget.svg = chart.svg
    widget.table = chart.table

    callback(null, widget)
  })
}

module.exports = { render }
