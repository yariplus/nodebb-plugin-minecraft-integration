// What the players graph and the TPS graph share: the last pings of a
// server drawn as a line chart.

const { getServerPings } = require('../servers')
const { lineChart } = require('../charts')

// The ranges the widget settings offer, in minutes. One ping is stored a minute.
const RANGES = [30, 60, 180, 360, 720, 1440]

// options: {value: ping => number, max, integers, title, unit}
function renderLineGraph (widget, options, callback) {
  const range = RANGES.indexOf(parseInt(widget.range, 10)) !== -1 ? parseInt(widget.range, 10) : 60

  getServerPings(widget.sid, range, (err, pings) => {
    if (err) return callback(err)

    const since = Date.now() - range * 60 * 1000

    const chart = lineChart({
      points: (pings || []).filter(ping => ping.timestamp >= since).map(ping => ({
        time: ping.timestamp,
        value: options.value(ping),
        label: ping.humanTime,
      })),
      max: options.max,
      integers: options.integers,
      title: options.title,
      unit: options.unit,
    })

    // Nothing in the range: the widget is left out, or shows "No data yet."
    if (!chart) return callback(new Error('No pings.'))

    widget.svg = chart.svg
    widget.table = chart.table
    widget.points = JSON.stringify(chart.points)
    widget.unit = options.unit
    widget.chartColor = /^#[0-9a-fA-F]{6}$/.test(widget.chartColor || '') && widget.useColors === 'on' ? widget.chartColor : ''

    callback(null, widget)
  })
}

module.exports = { renderLineGraph, RANGES }
