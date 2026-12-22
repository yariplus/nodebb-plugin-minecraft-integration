// Charts drawn on the forum, and the line graph widgets (#82).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { db } = h
const charts = h.load('lib/charts')
const Servers = h.load('lib/servers')
const { getGraph } = h.load('lib/widgets/graphs')
const { render: renderPlayers } = h.load('lib/widgets/players-graph')
const { render: renderPing } = h.load('lib/widgets/ping-graph')

test('bar chart: escaped labels, blended colours, nothing for no items', () => {
  const chart = charts.barChart({
    items: [{ label: 'Notch', value: 7200000, valueLabel: '2 hours' }, { label: '<jeb_>', value: 600000, valueLabel: '10 minutes' }, { label: 'x', value: 0, valueLabel: '0' }],
    from: '#ff0000',
    to: '#0000ff',
    title: 't',
  })

  assert.strictEqual((chart.svg.match(/<rect/g) || []).length, 3)
  assert.deepStrictEqual(chart.svg.match(/<rect[^>]*fill: #[0-9a-f]{6}/g).map(rect => rect.slice(-7)), ['#ff0000', '#800080', '#0000ff'])
  assert(chart.svg.includes('&lt;jeb_&gt;') && !chart.svg.includes('<jeb_>'))
  assert.strictEqual(charts.barChart({ items: [] }), null)
  // A colour that is not #rrggbb is ignored.
  assert(!charts.barChart({ items: [{ label: 'a', value: 1 }], from: 'red' }).svg.includes('fill:'))
})

test('a value inside a bar can be read on the bar\'s colour', () => {
  const inside = color => charts.barChart({ items: [{ label: 'a', value: 1, valueLabel: '1' }], from: color, to: color }).svg.match(/mi-chart-bar-value-inside"[^>]*fill: (#[0-9a-f]{6})/)[1]
  assert.deepStrictEqual(['#ffffff', '#ffff55', '#000080', '#aa0000'].map(inside), ['#000000', '#000000', '#ffffff', '#ffffff'])
})

test('a long value stays off the names and inside the drawing', () => {
  const [longText, shortText] = ['21 days, 7 hours, 12 minutes', '21d 7h']
  const values = (...items) => [...charts.barChart({ items: items.map(value => ({ label: 'Notch', value, valueLabel: longText, shortLabel: shortText })) }).svg
    .matchAll(/mi-chart-bar-value( mi-chart-bar-value-inside)?" x="([\d.]+)"[^>]*>([^<]+)</g)].map(([, inside, x, text]) => ({ inside: !!inside, x: Number(x), text }))

  const [full, tiny] = values(100, 1)
  assert.deepStrictEqual([full.inside, full.text], [true, longText])
  assert.deepStrictEqual([tiny.inside, tiny.text], [false, longText])

  // One that doesn't fit makes all of them short, so they read alike.
  assert.deepStrictEqual(values(100, 50, 1).map(({ inside, text }) => [inside, text]), [[true, shortText], [false, shortText], [false, shortText]])

  // Without a short form the whole one is shown.
  assert(charts.barChart({ items: [{ label: 'a', value: 2, valueLabel: 'x'.repeat(60) }] }).svg.includes('x'.repeat(60)))
})

test('colour mix and ticks', () => {
  assert.strictEqual(charts.mix('#000000', '#ffffff', 0.5), '#808080')
  assert.deepStrictEqual(charts.ticks(20, 4, false), [0, 5, 10, 15, 20])
  assert.deepStrictEqual(charts.ticks(3, 4, true), [0, 1, 2, 3])
})

test('line chart: points in drawing coordinates, a table, nothing for no points', () => {
  const now = Date.now()
  const chart = charts.lineChart({
    points: [{ time: now, value: 3, label: 'b' }, { time: now - 60000, value: 1, label: '<a>' }],
    integers: true,
    title: 'Players',
    unit: 'Players',
  })

  assert.strictEqual(chart.points.length, 2)
  assert.deepStrictEqual(chart.points.map(p => p[3]), [1, 3])
  // With their time, which the page writes in the reader's own time zone.
  assert.deepStrictEqual(chart.points.map(p => p[4]), [now - 60000, now])
  assert(chart.table.includes(`<td data-time="${now}">b</td>`) && chart.svg.includes(`data-time="${now}">b</text>`))
  assert(chart.svg.includes('&lt;a&gt;') && !chart.svg.includes('<a>'))
  assert(chart.table.includes('<td>3</td>'))
  assert.strictEqual(charts.lineChart({ points: [] }), null)
})

test('latency graph: only readings in the range, with range buttons when asked', async () => {
  const now = Date.now()
  for (let i = 1; i <= 90; i++) db.sortedSetAdd('mi:server:0:latencies', now - i * 60000, `${now - i * 60000}:${10 + (i % 7)}`)
  db.sortedSetAdd('mi:server:0:latencies', now - 3 * 86400000, `${now - 3 * 86400000}:999`)

  const widget = await h.call(renderPing, { sid: '0', range: '60', rangeButtons: 'on' })
  const points = JSON.parse(widget.points)

  assert(points.length >= 59 && points.length <= 61)
  assert(!points.some(p => p[3] === 999))
  assert.strictEqual(widget.unit, 'ms')
  assert.deepStrictEqual(widget.ranges.map(r => r.minutes), [30, 60, 180, 360, 720, 1440])
  assert.strictEqual(widget.ranges.find(r => r.selected).minutes, 60)
})

test('getGraph redraws for another range and checks its input', async () => {
  const chart = await h.call(getGraph, { sid: '0', widget: 'mi-ping-graph', range: '180' })
  assert(chart.points.length >= 89)
  assert.strictEqual(chart.range, 180)
  assert(chart.svg.startsWith('<svg'))

  assert.strictEqual((await h.call(getGraph, { sid: '0', widget: 'mi-ping-graph', range: '7' })).range, 60)
  await assert.rejects(h.call(getGraph, { sid: '0', widget: 'constructor', range: '60' }))
  await assert.rejects(h.call(getGraph, { sid: 'x', widget: 'mi-players-graph' }))
  assert.strictEqual(await h.call(getGraph, { sid: '5', widget: 'mi-tps-graph', range: '60' }), null)
})

test('players and TPS graphs read the per-minute pings', async () => {
  const minute = Math.floor(Date.now() / 60000) * 60000
  for (let i = 0; i < 5; i++) {
    await h.call((d, n) => Servers.setServerStatus('0', { players: JSON.stringify([{ name: 'a', id: '1' }]), tps: 20 }, minute - i * 60000, n))
  }

  const players = await h.call(renderPlayers, { sid: '0', range: '30' })
  assert(JSON.parse(players.points).every(p => p[3] === 1))
  assert.deepStrictEqual(players.ranges, [])

  const tps = await h.call(getGraph, { sid: '0', widget: 'mi-tps-graph', range: '30' })
  assert(tps.points.every(p => p[3] === 20))
  assert.strictEqual(tps.unit, 'TPS')
})

test('a redrawn graph has its table headers translated', async () => {
  const chart = await h.call(getGraph, { sid: '0', widget: 'mi-ping-graph', range: '60' })
  assert(chart.table.includes('<th scope="col">Time</th>'))
  assert(!chart.table.includes('[['))
})
