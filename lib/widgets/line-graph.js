// What the players, TPS and latency graphs share: a server's readings over
// the last minutes, drawn as a line chart.

const { db } = require('../nodebb')
const { getServerPingReadings, getServerLatencies } = require('../servers')
const { lineChart } = require('../charts')

// The ranges the widget settings and the range buttons offer, in minutes.
// One reading is stored a minute.
const RANGES = [30, 60, 180, 360, 720, 1440]
const DEFAULT_RANGE = 60

const validRange = range => (RANGES.indexOf(parseInt(range, 10)) !== -1 ? parseInt(range, 10) : DEFAULT_RANGE)

// The newest member of a sorted set of readings, which changes with each
// reading stored. A cached chart is drawn again when it does.
const newest = key => (sid, next) => db.getSortedSetRevRange(key(sid), 0, 0, (err, members) => next(err, members && members.length ? String(members[0]) : ''))

// Readings from the per-minute pings the server sends (players, TPS): each
// ping's {timestamp, humanTime, count, tps}. value: what to draw of a ping,
// or null to leave it out.
const fromPings = value => {
  const readings = (sid, range, since, next) => getServerPingReadings(sid, since, (err, pings) => {
    if (err) return next(err)

    next(null, (pings || []).map(ping => ({
      time: ping.timestamp,
      value: value(ping),
      label: ping.humanTime,
    })).filter(point => point.value !== null))
  })
  readings.latest = newest(sid => `mi:server:${sid}:pings`)
  return readings
}

// Readings from the latencies the forum measures.
const fromLatencies = (sid, range, since, next) => getServerLatencies(sid, since, (err, latencies) => {
  if (err) return next(err)

  next(null, latencies.map(entry => ({ time: entry.timestamp, value: entry.latency, label: entry.humanTime })))
})
fromLatencies.latest = newest(sid => `mi:server:${sid}:latencies`)

// Charts drawn in the last minute, by graph, server, range and newest
// reading. A page view or range change in between reads only the newest
// reading; a new one draws the chart again at once.
const CACHE_TIME = 60 * 1000
let cache = new WeakMap()

function cached (options, key) {
  const charts = cache.get(options)
  const entry = charts && charts.get(key)
  return entry && Date.now() - entry.time < CACHE_TIME ? entry.chart : null
}

function store (options, key, chart) {
  if (!cache.has(options)) cache.set(options, new Map())
  const charts = cache.get(options)
  const now = Date.now()

  charts.forEach((entry, k) => { if (now - entry.time >= CACHE_TIME) charts.delete(k) })
  charts.set(key, { time: now, chart })
}

function clearCache () {
  cache = new WeakMap()
}

// The chart of one graph for a server and range, as {svg, table, points,
// unit, range}. The widgets and the getGraph socket both draw with this.
// options: {readings, max, integers, title, unit}
function drawLineGraph (sid, range, options, callback) {
  range = validRange(range)

  const latest = options.readings.latest || ((sid, next) => next(null, null))

  latest(sid, (err, newestReading) => {
    if (err) return callback(err)

    // Without a way to tell a new reading, nothing is cached.
    const key = newestReading === null ? null : `${sid}:${range}:${newestReading}`
    const hit = key && cached(options, key)
    if (hit) return callback(null, { ...hit })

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

      const drawn = { svg: chart.svg, table: chart.table, points: chart.points, unit: options.unit, range }
      if (key) store(options, key, drawn)
      callback(null, { ...drawn })
    })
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
    widget.lineColor = widget.chartColor || widget.textColor

    // The buttons readers can change the range with.
    widget.ranges = widget.rangeButtons === 'on' ? RANGES.map(minutes => ({
      minutes,
      hours: minutes >= 60 ? minutes / 60 : 0,
      selected: minutes === chart.range,
    })) : []

    callback(null, widget)
  })
}

module.exports = { renderLineGraph, drawLineGraph, fromPings, fromLatencies, clearCache, RANGES }
