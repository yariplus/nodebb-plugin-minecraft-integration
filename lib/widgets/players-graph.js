const { renderLineGraph } = require('./line-graph')

function render (widget, callback) {
  renderLineGraph(widget, {
    value: ping => (Array.isArray(ping.players) ? ping.players.length : 0),
    // Room above a nearly empty server's line.
    max: 4,
    integers: true,
    title: 'Players online over time',
    unit: 'Players',
  }, callback)
}

module.exports = { render }
