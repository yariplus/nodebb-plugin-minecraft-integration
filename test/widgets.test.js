// Widgets rendered as the forum does: server text is never run as template
// code or translation keys (#224).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db, stubs } = h

// The translator must not see the rendered widgets.
let translated = 0
const translate = stubs['./src/translator'].translate
stubs['./src/translator'].translate = (...args) => { translated++; return translate(...args) }

const strings = require(path.join(h.dir, 'public/language/en-US/mi.json'))

// tx() as NodeBB has it: from the _i18n the page renders with.
benchpress.registerHelper('tx', function (key, ...args) {
  const [ns, name] = key.split(':')
  const text = this._i18n && this._i18n[ns] && this._i18n[ns][name]
  return text ? text.replace(/%(\d)/g, (x, i) => args[i - 1]) : key
})

// app.render, with the IMPORTs NodeBB inlines when it builds templates.
const load = name => fs.readFileSync(path.join(h.dir, 'public/templates', `${name}.tpl`), 'utf8')
  .replace(/<!-- IMPORT (\S+)\.tpl -->/g, (m, partial) => load(partial))
const app = {
  render: (tpl, data, next) => benchpress.compileRender(load(tpl), { config: {}, ...data }).then(html => next(null, html), next),
}

const Widgets = h.load('lib/widgets')
Widgets.init(app)

test('the MOTD is neither template code in the container nor a translation key', async () => {
  db.setObject('mi:server:0:config', { name: 'S', address: 'mc.example.com' })
  db.setObject('mi:server:0', { name: 'N {{title}}', motd: '{{body}} [[mi:no_data]]', lastPing: Date.now() })

  const widget = await h.call(Widgets.renderStatus, {
    uid: 0,
    res: { locals: { _i18n: { mi: strings } } },
    data: { sid: '0', showMOTD: 'on', container: '<div class="card"><h5>{{motd}}</h5><div class="card-body">{{body}}</div></div>' },
  })

  // NodeBB compiles the container with the widget as {{body}}.
  assert.strictEqual(widget.data.container.match(/\{\{body\}\}/g).length, 1)
  assert(widget.data.container.includes('&#123;&#123;body&#125;&#125; &lsqb;&lsqb;mi:no_data&rsqb;&rsqb;'))

  assert.strictEqual(translated, 0)
  assert(widget.html.includes('{{body}} &lsqb;&lsqb;mi:no_data&rsqb;&rsqb;'), widget.html)
  // The template's own strings, in the visitor's language.
  assert(widget.html.includes(`<strong>${strings.status}</strong>`))
})

test('the map address drops the Minecraft port and uses the forum scheme (#226)', () => {
  const MapWidget = h.load('lib/widgets/map')

  assert.strictEqual(MapWidget.mapHost('mc.example.com:25565'), 'mc.example.com')
  assert.strictEqual(MapWidget.mapHost('[::1]:25565'), '[::1]')
  assert.strictEqual(MapWidget.mapHost('mc.example.com'), 'mc.example.com')

  assert.strictEqual(MapWidget.baseUri({ address: 'mc.example.com:25565' }), 'http://mc.example.com:8123/')
  stubs.nconf.get = k => (k === 'url' ? 'https://forum.example.com' : undefined)
  assert.strictEqual(MapWidget.baseUri({ address: 'mc.example.com:25565' }), 'https://mc.example.com:8123/')
  assert.strictEqual(MapWidget.baseUri({ address: 'x', mapuri: 'https://map.example.com' }), 'https://map.example.com/')

  const dynmap = new URL(MapWidget.mapUri({ address: 'x', mapworld: 'world', maptype: 'flat', mapx: '10', mapz: '-5', mapzoom: 'bad' }))
  assert.strictEqual(dynmap.searchParams.get('worldname'), 'world')
  assert.strictEqual(dynmap.searchParams.get('mapname'), 'flat')
  assert.strictEqual(dynmap.searchParams.get('x'), '10')
  assert.strictEqual(dynmap.searchParams.get('z'), '-5')
  assert.strictEqual(dynmap.searchParams.get('zoom'), null)

  assert.strictEqual(MapWidget.mapUri({ address: 'x', mapplugin: 'overviewer', mapworld: 'world', maptype: 'day' }), 'https://x:8123/#/0/64/0/-2/world/day')
})

test('the map widget links to the full map when set to (#226)', async () => {
  const on = await h.call(Widgets.renderMap, { uid: 0, data: { sid: '0', showlargemap: 'on', mapuri: 'https://map.example.com/' } })
  assert(on.html.includes('href="https://map.example.com/"'))

  const off = await h.call(Widgets.renderMap, { uid: 0, data: { sid: '0' } })
  assert(!off.html.includes('mi-map-open'))
})

test('a list with nothing in it is left out, or says so', async () => {
  const locals = { res: { locals: { _i18n: { mi: strings } } } }
  for (const render of [Widgets.renderTopList, Widgets.renderScoreboardList, Widgets.renderVoteList, Widgets.renderTopGraph]) {
    await db.setObject('mi:server:0:objective:kills', { name: 'kills', entriesJSON: '[]' })
    assert.strictEqual(await h.call(render, { ...locals, data: { sid: '0', objective: 'kills' } }), undefined)
    const { html } = await h.call(render, { ...locals, data: { sid: '0', objective: 'kills', showNoData: 'on' } })
    assert(html.includes('mi-no-data'), html)
  }
  translated = 0
})

test('the scores\' bars and the forum\'s default text colour are there without the page\'s script', async () => {
  const locals = { res: { locals: { _i18n: { mi: strings } } } }
  const entries = [{ id: 'a'.repeat(32), name: 'Ann', score: 8 }, { id: 'b'.repeat(32), name: 'Bob', score: 2 }, { id: 'c'.repeat(32), name: 'Cid', score: -1 }]
  await db.setObject('mi:server:0:objective:kills', { name: 'kills', entriesJSON: JSON.stringify(entries) })

  const Config = h.load('lib/config')
  const { getDefaultColors } = Config
  let { html } = await h.call(Widgets.renderScoreboardList, { ...locals, data: { sid: '0', objective: 'kills' } })
  assert.deepStrictEqual(html.match(/width:[\d.]+%/g), ['width:100%', 'width:25%', 'width:0%'])
  assert(!html.includes('unset') && !html.includes('style="color'))

  Config.getDefaultColors = () => ({ colorText: '#12ab34' })
  ;({ html } = await h.call(Widgets.renderScoreboardList, { ...locals, data: { sid: '0', objective: 'kills' } }))
  assert(html.includes('class="score" style="color:#12ab34"'), html)
  await h.call((d, n) => h.load('lib/servers').setServerStatus('0', { sid: '0', timestamp: 1, tps: 20 }, Math.floor(Date.now() / 60000) * 60000, n))
  ;({ html } = await h.call(Widgets.renderTPSGraph, { ...locals, data: { sid: '0' } }))
  assert(html.includes('style="--mi-chart-color: #12ab34; --mi-chart-label: #12ab34;"'), html)
  Config.getDefaultColors = getDefaultColors
})

test('a graph\'s table has its headers in the visitor\'s language', async () => {
  const minute = Math.floor(Date.now() / 60000) * 60000
  db.sortedSetAdd('mi:server:0:pings', minute, minute)
  db.setObject(`mi:server:0:ping:${minute}`, { tps: 20, count: 1 })
  const render = i18n => h.call(Widgets.renderPlayersGraph, { uid: 0, res: { locals: { _i18n: i18n } }, data: { sid: '0' } })

  assert((await render({ mi: { ...strings, graph_time: 'Zeit' } })).html.includes('<th scope="col">Zeit</th>'))
  // A language without the plugin's strings.
  assert((await render({})).html.includes(`<th scope="col">${strings.graph_time}</th>`))
})
