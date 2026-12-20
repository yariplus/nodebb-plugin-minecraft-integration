// The line graphs a page may redraw: for a range a reader picked, or with
// the newest readings when the server's status comes.

const { translator } = require('../nodebb')

const { drawLineGraph } = require('./line-graph')

const GRAPHS = {
  'mi-players-graph': require('./players-graph').GRAPH,
  'mi-tps-graph': require('./tps-graph').GRAPH,
  'mi-ping-graph': require('./ping-graph').GRAPH,
}

// data: {sid, widget, range}. Answers {svg, table, points, unit, range}, or
// null when there are no readings in the range.
function getGraph (data, next) {
  const sid = parseInt(data && data.sid, 10)
  const graph = data && Object.prototype.hasOwnProperty.call(GRAPHS, data.widget) ? GRAPHS[data.widget] : null

  if (!(sid >= 0) || !graph) return next(new Error('[[error:invalid-data]]'))

  drawLineGraph(sid, data.range, graph, (err, chart) => {
    if (err || !chart) return next(null, null)

    // The widget's HTML is translated when it is rendered; a redrawn table
    // has to be translated here. It holds only times and numbers.
    translator.translate(chart.table, table => next(null, { ...chart, table }))
  })
}

module.exports = { getGraph }
