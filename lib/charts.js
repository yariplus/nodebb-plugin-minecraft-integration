// Charts
//
// Draws charts as SVG on the server, so a widget shows its chart as soon as
// the page does and needs no chart library in the browser. client.js adds
// the hover line and tooltip from the points stored on the wrapper.
//
// Colours are not set here. The line takes the wrapper's text colour
// (`currentColor`), which the widget sets from its settings or leaves to the
// theme, and the axes and labels use the classes styled in style.scss.

const { escapeHTML, readableOn } = require('./utils')

// Sized for a sidebar: at about 250 to 350 pixels wide the labels are
// close to their nominal 12 pixels.
const WIDTH = 300
const HEIGHT = 170
const MARGIN = { top: 10, right: 12, bottom: 24, left: 30 }

const round = n => Math.round(n * 10) / 10

// A round number of at most about `count` steps from 0 to max.
function ticks (max, count, integers) {
  const raw = max / count
  const power = Math.pow(10, Math.floor(Math.log10(raw)))
  let step = [1, 2, 5, 10].map(m => m * power).find(s => s >= raw)

  if (integers) step = Math.max(1, Math.round(step))

  const out = []

  for (let v = 0; v <= max + step / 1000; v += step) out.push(Math.round(v * 1000) / 1000)

  return out
}

// A line chart of one series over time.
//
// options:
//   points    [{time, value, label}] in any order; time in milliseconds,
//             label the time as shown until client.js writes it in the
//             reader's own time zone
//   max       the least value the top of the y axis may have
//   integers  the values are counts: whole ticks and a stepped line
//   title     what the chart shows, for screen readers
//   unit      what one value is, for the table: "Players"
//
// Returns {svg, table, points}: the drawing, the same data as a table for
// readers who cannot see it, and the points in the drawing's coordinates for
// the hover layer: [[x, y, label, value, time]]. Null when there are no
// points.
function lineChart (options) {
  const points = (options.points || [])
    .filter(point => point && isFinite(point.time) && isFinite(point.value))
    .sort((a, b) => a.time - b.time)

  if (!points.length) return null

  const integers = !!options.integers
  const top = Math.max(options.max || 0, ...points.map(point => point.value), integers ? 1 : 0.001)
  const yTicks = ticks(top, 4, integers)
  const yMax = yTicks[yTicks.length - 1] >= top ? yTicks[yTicks.length - 1] : yTicks[yTicks.length - 1] + (yTicks[1] - yTicks[0])

  const left = MARGIN.left
  const right = WIDTH - MARGIN.right
  const bottom = HEIGHT - MARGIN.bottom
  const first = points[0].time
  const span = points[points.length - 1].time - first

  // A single point sits in the middle.
  const x = time => round(span ? left + (time - first) / span * (right - left) : (left + right) / 2)
  const y = value => round(bottom - value / yMax * (bottom - MARGIN.top))

  const placed = points.map(point => [x(point.time), y(point.value), String(point.label || ''), point.value, point.time])

  // A count holds until the next reading, so its line is stepped.
  let line = `M${placed[0][0]} ${placed[0][1]}`

  for (let i = 1; i < placed.length; i++) {
    line += integers ? `H${placed[i][0]}V${placed[i][1]}` : `L${placed[i][0]} ${placed[i][1]}`
  }

  const area = `${line}V${bottom}H${placed[0][0]}Z`

  const grid = yTicks.filter(value => value <= yMax).map(value => {
    const py = y(value)

    return `<line class="mi-chart-grid" x1="${left}" x2="${right}" y1="${py}" y2="${py}"/>` +
      `<text class="mi-chart-label" x="${left - 6}" y="${py}" text-anchor="end" dominant-baseline="middle">${value}</text>`
  }).join('')

  // Label the first, middle and last times (or fewer if there aren't three).
  const marks = [...new Set([0, Math.floor((placed.length - 1) / 2), placed.length - 1])]
    // The middle one is left out when it would run into an end one.
    .filter((index, i, all) => i === 0 || i === all.length - 1 || (placed[index][0] - placed[0][0] > 70 && placed[all[all.length - 1]][0] - placed[index][0] > 70))
  const anchors = marks.length === 1 ? ['middle'] : marks.length === 2 ? ['start', 'end'] : ['start', 'middle', 'end']
  const times = marks.map((index, i) =>
    `<text class="mi-chart-label" x="${placed[index][0]}" y="${HEIGHT - 6}" text-anchor="${anchors[i]}" data-time="${placed[index][4]}">${escapeHTML(placed[index][2])}</text>`
  ).join('')

  const single = placed.length === 1 ? `<circle class="mi-chart-dot" cx="${placed[0][0]}" cy="${placed[0][1]}" r="4"/>` : ''

  const svg = `<svg class="mi-chart-svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeHTML(options.title || '')}" preserveAspectRatio="xMidYMid meet">` +
    grid +
    `<line class="mi-chart-axis" x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}"/>` +
    // Grouped, so that it can be drawn in from the left.
    `<g class="mi-chart-series">${placed.length > 1 ? `<path class="mi-chart-area" d="${area}"/><path class="mi-chart-line" d="${line}"/>` : single}</g>` +
    times +
    `<g class="mi-chart-hover" visibility="hidden"><line class="mi-chart-crosshair" y1="${MARGIN.top}" y2="${bottom}"/><circle class="mi-chart-dot" r="4"/></g>` +
    '</svg>'

  const table = '<table class="visually-hidden">' +
    `<caption>${escapeHTML(options.title || '')}</caption>` +
    `<thead><tr><th scope="col">[[mi:graph_time]]</th><th scope="col">${escapeHTML(options.unit || '')}</th></tr></thead><tbody>` +
    // At most about 60 rows, evenly spread.
    placed.filter((point, i) => i % Math.ceil(placed.length / 60) === 0 || i === placed.length - 1).map(point => `<tr><td data-time="${point[4]}">${escapeHTML(point[2])}</td><td>${point[3]}</td></tr>`).join('') +
    '</tbody></table>'

  return { svg, table, points: placed }
}

const hex = color => /^#[0-9a-fA-F]{6}$/.test(color || '') ? color : null

// The colour `t` of the way from `from` to `to`, both #rrggbb.
function mix (from, to, t) {
  const a = parseInt(from.slice(1), 16)
  const b = parseInt(to.slice(1), 16)
  const channel = shift => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t)

  return `#${((1 << 24) + (channel(16) << 16) + (channel(8) << 8) + channel(0)).toString(16).slice(1)}`
}

const BAR_HEIGHT = 18
const BAR_GAP = 6
const BAR_LABEL_WIDTH = 96
// A name of 16 characters, the most a player's has, in the labels' size.
const MAX_BAR_LABEL_WIDTH = 124
const CHARACTER_WIDTH = 7.4

// About how wide a text is, in the labels' size. Chinese, Japanese and Korean
// characters are as wide as they are high.
const textWidth = text => [...String(text)].reduce((width, character) => width + (character > '\u2e7f' ? 12 : 6.6), 0)

// A bar chart of ranked items, the largest first, one row each.
//
// options:
//   items     [{label, value, valueLabel, shortLabel}]; value a number,
//             valueLabel how it is written, such as "3 hours, 2 minutes", and
//             shortLabel the same where there is no room for that, "3h 2m"
//   from, to  optional #rrggbb colours of the first and last bar; without
//             them the bars take the wrapper's text colour
//   title     what the chart shows, for screen readers
//   unit      what one value is, for the table
//
// Returns {svg, table}, or null when there are no items.
function barChart (options) {
  const items = (options.items || [])
    .filter(item => item && isFinite(item.value) && item.value >= 0)
    .sort((a, b) => b.value - a.value)

  if (!items.length) return null

  const from = hex(options.from)
  const to = hex(options.to) || from
  const height = items.length * (BAR_HEIGHT + BAR_GAP) - BAR_GAP + 2
  const longest = Math.max(...items.map(item => String(item.label).length))
  const left = Math.min(MAX_BAR_LABEL_WIDTH, Math.max(BAR_LABEL_WIDTH, Math.ceil(longest * CHARACTER_WIDTH) + 6))
  const span = WIDTH - left - 2
  const max = items[0].value || 1

  const valueOf = item => String(item.valueLabel !== undefined ? item.valueLabel : item.value)
  const widthOf = item => round(Math.max(2, item.value / max * span))
  // The value goes inside a long bar and after a short one. When one of them
  // would run over the name or out of the drawing, all take their short form.
  const fitsInside = (text, width) => width >= textWidth(text) + 8
  const fitsAfter = (text, width) => left + width + 4 + textWidth(text) <= WIDTH
  const useShort = items.some(item => !fitsInside(valueOf(item), widthOf(item)) && !fitsAfter(valueOf(item), widthOf(item)))

  const rows = items.map((item, i) => {
    const y = i * (BAR_HEIGHT + BAR_GAP) + 1
    const width = widthOf(item)
    const color = from && (items.length > 1 ? mix(from, to, i / (items.length - 1)) : from)
    const fill = color ? ` style="fill: ${color}"` : ''
    const value = valueOf(item)
    const shown = useShort && item.shortLabel !== undefined ? String(item.shortLabel) : value
    const inside = fitsInside(shown, width) && (width > span * 0.6 || !fitsAfter(shown, width))

    // --mi-i staggers the bars as they grow in.
    return `<g class="mi-chart-bar-row" style="--mi-i: ${i}"><title>${escapeHTML(String(item.label))}: ${escapeHTML(value)}</title>` +
      `<text class="mi-chart-label mi-chart-bar-name" x="${left - 6}" y="${y + BAR_HEIGHT / 2}" text-anchor="end" dominant-baseline="middle">${escapeHTML(String(item.label))}</text>` +
      `<rect class="mi-chart-bar" x="${left}" y="${y}" width="${width}" height="${BAR_HEIGHT}" rx="2"${fill}/>` +
      `<text class="mi-chart-label mi-chart-bar-value${inside ? ' mi-chart-bar-value-inside' : ''}" x="${inside ? left + width - 4 : left + width + 4}" y="${y + BAR_HEIGHT / 2}" text-anchor="${inside ? 'end' : 'start'}" dominant-baseline="middle"${inside && color ? ` style="fill: ${readableOn(color)}"` : ''}>${escapeHTML(shown)}</text></g>`
  }).join('')

  const svg = `<svg class="mi-chart-svg" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-label="${escapeHTML(options.title || '')}" preserveAspectRatio="xMidYMid meet">${rows}</svg>`

  const table = '<table class="visually-hidden">' +
    `<caption>${escapeHTML(options.title || '')}</caption>` +
    `<thead><tr><th scope="col">[[mi:player]]</th><th scope="col">${escapeHTML(options.unit || '')}</th></tr></thead><tbody>` +
    items.map(item => `<tr><td>${escapeHTML(String(item.label))}</td><td>${escapeHTML(valueOf(item))}</td></tr>`).join('') +
    '</tbody></table>'

  return { svg, table }
}

module.exports = { lineChart, barChart, ticks, mix }
