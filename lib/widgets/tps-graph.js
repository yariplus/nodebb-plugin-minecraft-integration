const { renderLineGraph } = require('./line-graph')

function render (widget, callback) {
  renderLineGraph(widget, {
    value: ping => Math.max(0, Math.round((parseFloat(ping.tps) || 0) * 10) / 10),
    // A healthy server runs at 20 ticks a second.
    max: 20,
    integers: false,
    title: 'Server ticks per second over time',
    unit: 'TPS',
  }, callback)
}

module.exports = { render }
