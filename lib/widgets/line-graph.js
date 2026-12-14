// What the players, TPS and latency graphs share: a server's readings over
// the last minutes, drawn as a line chart.

const { getServerPings, getServerLatencies } = require('../servers')
const { lineChart } = require('../charts')

// The ranges the widget settings and the range buttons offer, in minutes.
// One reading is stored a minute.
const RANGES = [30, 60, 180, 360, 720, 1440]
const DEFAULT_RANGE = 60

const validRange = range => (RANGES.indexOf(parseInt(range, 10)) !== -1 ? parseInt(range, 10) : DEFAULT_RANGE)

// Readings from the per-minute pings the server sends (players, TPS).
const fromPings = value => (sid, range, since, next) => getServerPings(sid, range, (err, pings) => {
  if (err) return next(err)

  next(null, (pings || []).filter(ping => ping.timestamp >= since).map(ping => ({
    time: ping.timestamp,
    value: value(ping),
    label: ping.humanTime,
  })))
})

// Readings from the latencies the forum measures.
const fromLatencies = (sid, range, since, next) => getServerLatencies(sid, since, (err, latencies) => {
  if (err) return next(err)

  next(null, latencies.map(entry => ({ time: entry.timestamp, value: entry.latency, label: entry.humanTime })))
})

// The chart of one graph for a server and range, as {svg, table, points,
// unit, range}. The widgets and the getGraph socket both draw with this.
// options: {readings, max, integers, title, unit}
function drawLineGraph (sid, range, options, callback) {
  range = validRange(range)

  const since = Date.now() - range * 60 * 1000

  options.readings(sid, range, since, (err, points) => {
    if (err) return callback(err)

    const chart = lineChart({
      points,
      max: options.max,
      integers: options.integers,
      title: options.title,
      unit: options.unit,
    })

    // Nothing in the range: the widget is left out, or shows "No data yet."
    if (!chart) return callback(new Error('No readings.'))

    callback(null, { svg: chart.svg, table: chart.table, points: chart.points, unit: options.unit, range })
  })
}

function renderLineGraph (widget, options, callback) {
  drawLineGraph(widget.sid, widget.range, options, (err, chart) => {
    if (err) return callback(err)

    widget.svg = chart.svg
    widget.table = chart.table
    widget.points = JSON.stringify(chart.points)
    widget.unit = chart.unit
    widget.range = chart.range
    widget.chartColor = /^#[0-9a-fA-F]{6}$/.test(widget.chartColor || '') && widget.useColors === 'on' ? widget.chartColor : ''

    // The buttons readers can change the range with.
    widget.ranges = widget.rangeButtons === 'on' ? RANGES.map(minutes => ({
      minutes,
      hours: minutes >= 60 ? minutes / 60 : 0,
      selected: minutes === chart.range,
    })) : []

    callback(null, widget)
  })
}

module.exports = { renderLineGraph, drawLineGraph, fromPings, fromLatencies, RANGES }
