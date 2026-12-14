const { renderLineGraph, fromPings } = require('./line-graph')

const GRAPH = {
  readings: fromPings(ping => (ping.count !== undefined ? parseInt(ping.count, 10) || 0 : Array.isArray(ping.players) ? ping.players.length : 0)),
  // Room above a nearly empty server's line.
  max: 4,
  integers: true,
  title: 'Players online over time',
  unit: 'Players',
}

const render = (widget, callback) => renderLineGraph(widget, GRAPH, callback)

module.exports = { render, GRAPH }
