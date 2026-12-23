// What a widget's own options do: its colours, borders, title and server.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db, settings } = h
const strings = require(path.join(h.dir, 'public/language/en-US/mi.json'))
benchpress.registerHelper('tx', key => strings[key.split(':')[1]] || key)

const load = name => fs.readFileSync(path.join(h.dir, 'public/templates', `${name}.tpl`), 'utf8')
  .replace(/<!-- IMPORT (\S+)\.tpl -->/g, (m, partial) => load(partial))
const Widgets = h.load('lib/widgets')
Widgets.init({ render: (tpl, data, next) => benchpress.compileRender(load(tpl), { config: {}, ...data }).then(html => next(null, html), next) })

const render = data => h.call(Widgets.renderStatus, { uid: 0, data: { sid: '0', showMOTD: 'on', showPlayerCount: 'on', container: '', ...data } })
const BLACK = '#000000'

test.before(async () => {
  db.sortedSetAdd('mi:servers', 0, '0')
  db.setObject('mi:server:0:config', { name: '§aMy Server', address: 'mc.example.com' })
  db.setObject('mi:server:0', { name: 'Paper', motd: 'Hi {{name}}', version: 'Paper 1.21', lastPing: Date.now(), timestamp: Date.now(), maxPlayers: 20 })
  await h.tick()
})

test('a colour left black does not hide the text on a dark forum', async () => {
  // The widget editor sends every colour field, black until one is chosen.
  const untouched = { colorTitle: BLACK, colorMOTD: BLACK, colorLabels: BLACK, colorText: BLACK, colorStart: BLACK, colorEnd: BLACK }

  assert(!(await render(untouched)).html.includes(BLACK))
  // Nor do the ones not chosen when another is.
  const one = (await render({ ...untouched, useColors: 'on', colorLabels: '#ff0000' })).html
  assert(one.includes('color:#ff0000') && !one.includes(BLACK))

  // One saved by a version that ignored the box keeps the colour chosen.
  const html = (await render({ ...untouched, colorLabels: '#ff0000' })).html
  assert(html.includes('color:#ff0000') && !html.includes(BLACK))
})

test('the forum-wide default colours are used where the widget has none of its own', async t => {
  Object.assign(settings, { useDefaultColors: 1, defaultColorMOTD: '#111111', defaultColorLabels: '#222222', defaultColorText: '#333333' })
  t.after(() => { settings.useDefaultColors = 0 })

  const { html } = await render({ colorMOTD: BLACK, colorLabels: '#ff0000', colorText: 'red;x:y' })
  assert(html.includes('color:#111111') && html.includes('color:#ff0000') && html.includes('color:#333333'))
  assert(!html.includes('#222222') && !html.includes('x:y'))
})

test('the title has its colour, and the server\'s name and MOTD wherever they are asked for, once', async () => {
  const title = async (text, more) => (await render({ title: text, ...more })).data.title

  // The name set in the ACP: what the server sends is its software.
  assert.strictEqual(await title('{{name}}'), 'My Server')
  assert.strictEqual(await title('{{name}} / {{name}}'), 'My Server / My Server')
  // Text put in is not filled in again.
  assert.strictEqual(await title('{{motd}}'), 'Hi {{name}}')

  assert.strictEqual(await title('T', { useColors: 'on', colorTitle: '#123456' }), '<span style="color: #123456">T</span>')
  assert.strictEqual(await title('T', { useColors: 'on', colorTitle: '"><script>' }), 'T')
  assert.strictEqual(await title('T', { colorTitle: '#123456' }), 'T')
})

test('the name is known while the server is offline', async t => {
  const stored = { ...db.store.get('mi:server:0') }
  await db.delete('mi:server:0')
  t.after(() => db.setObject('mi:server:0', stored))

  assert.strictEqual((await render({ title: '{{name}}' })).data.title, 'My Server')
})

test('the borders of the avatars are given to the page', async () => {
  const { html } = await render({ border: 'dashed', useColors: 'on', colorStart: '#ff0000', colorEnd: '#0000ff' })
  assert.match(html, /data-border="dashed"\s+data-border-from="#ff0000"\s+data-border-to="#0000ff"/)

  assert(!(await render({ border: 'none', colorStart: '#ff0000' })).html.includes('data-border'))
  assert(!(await render({ border: 'x" onclick="y' })).html.includes('onclick'))
})

test('rows that have nothing yet are there for the next status to fill', async t => {
  const stored = { ...db.store.get('mi:server:0') }
  await db.delete('mi:server:0')
  t.after(() => db.setObject('mi:server:0', stored))

  const { html } = await render({})
  assert.match(html, /<tr hidden>\s*<td class="td-label" colspan="2">\s*<span class="mi-motd"/)
  assert.match(html, /<tr class="mi-version-row" hidden>/)
  assert.match(html, /data-online="Online" data-offline="Offline">Offline</)
})

test('a widget of a deleted or disabled server is left out, whatever it is set to show', async t => {
  const widget = sid => h.call(Widgets.renderStatus, { uid: 0, data: { sid, showNoData: 'on' } })

  assert.strictEqual(await widget('77'), undefined)

  await db.setObjectField('mi:server:0:config', 'disable', '1')
  t.after(() => db.deleteObjectField('mi:server:0:config', 'disable'))
  assert.strictEqual(await widget('0'), undefined)
})

test('the widget editor offers only options that do something', () => {
  const fields = tpl => new Set([...load(`admin/partials/minecraft-integration/widgets/${tpl}`).matchAll(/name="([^"]+)"/g)].map(m => m[1]))

  // The players grid has no MOTD.
  assert(!fields('players-grid').has('colorMOTD'))
  // Each opens by itself: one opened by its class opened those of every widget.
  assert(!/data-bs-target="\./.test(load('admin/partials/minecraft-integration/widgets/status')))
})

test('the preview has the title as text', async () => {
  const { title } = await h.call((d, n) => Widgets.preview(d, 1, n), { widget: 'mi-status', data: { sid: '0', title: "Tom & Jerry's {{name}}" } })
  assert.strictEqual(title, "Tom & Jerry's My Server")
})

test('the lists and graphs use the colours chosen, and only with custom colours on', async () => {
  const id = 'a'.repeat(32)
  db.setObject(`yuuid:${id}`, { name: 'Alice' })
  db.sortedSetAdd('mi:server:0:players:playtime', 60000, id)
  await h.tick()
  const list = async more => (await h.call(Widgets.renderTopList, { uid: 0, data: { sid: '0', container: '', colorText: BLACK, colorBar: BLACK, colorTally: BLACK, ...more } })).html
  const graph = async more => (await h.call(Widgets.renderTopGraph, { uid: 0, data: { sid: '0', container: '', colorText: BLACK, colorStart: BLACK, colorEnd: BLACK, ...more } })).html

  assert(!(await list({ colorTally: '#00ff00' })).includes('#00ff00'))
  const chosen = await list({ useColors: 'on', colorTally: '#00ff00' })
  assert(chosen.includes('background-color:#00ff00') && !chosen.includes(BLACK), chosen)

  assert(!(await graph({ colorEnd: '#00ff00' })).includes('fill: '))
  // One of the two is the colour of every bar.
  const bars = await graph({ useColors: 'on', colorEnd: '#00ff00' })
  assert(bars.includes('fill: #00ff00') && !bars.includes(BLACK), bars)
})
