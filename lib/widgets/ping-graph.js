// How long the forum takes to reach the server, measured each minute with a
// Server List Ping. Only servers with Server List Ping on have readings.
const { renderLineGraph, fromLatencies } = require('./line-graph')

const GRAPH = {
  readings: fromLatencies,
  // Room above a fast server's line.
  max: 50,
  integers: false,
  title: 'Server latency over time',
  unit: 'ms',
}

const render = (widget, callback) => renderLineGraph(widget, GRAPH, callback)

module.exports = { render, GRAPH }
