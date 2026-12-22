const { renderLineGraph, fromPings } = require('./line-graph')

const GRAPH = {
  readings: fromPings(ping => (ping.tps === null ? null : Math.max(0, Math.round((parseFloat(ping.tps) || 0) * 10) / 10))),
  // A healthy server runs at 20 ticks a second.
  max: 20,
  integers: false,
  title: 'Server ticks per second over time',
  unit: 'TPS',
}

const render = (widget, callback) => renderLineGraph(widget, GRAPH, callback)

module.exports = { render, GRAPH }
