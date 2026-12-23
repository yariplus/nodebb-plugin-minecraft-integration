// The widgets and their forms on a forum that was updated and restarted, but
// not built: NodeBB has none of the templates that are new.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db, stubs } = h

benchpress.registerHelper('tx', key => key)
stubs.benchpressjs = benchpress

const Widgets = h.load('lib/widgets')

// What Express gives when there is no such template.
const missing = name => Object.assign(new Error(`Failed to lookup view "${name}"`), { view: {} })
const views = path.join(h.dir, 'public/templates')
const load = name => fs.readFileSync(path.join(views, `${name}.tpl`), 'utf8').replace(/<!-- IMPORT (\S+)\.tpl -->/g, (m, partial) => load(partial))
const built = (name, data, next) => benchpress.compileRender(load(name), data).then(html => next(null, html), next)

test.before(() => {
  db.sortedSetAdd('mi:servers', 0, '0')
  db.setObject('mi:server:0:config', { name: 'S', address: 'mc.example.com' })
  db.setObject('mi:server:0', { name: 'S', motd: 'Hello', lastPing: Date.now(), players: '[]' })
})

test('widgets show without the new templates', async () => {
  const render = () => h.call(Widgets.renderStatus, { uid: 0, res: { locals: { _i18n: {} } }, data: { sid: '0', showMOTD: 'on', container: '' } })

  Widgets.init({ render: built })
  const { html } = await render()
  assert.match(html, /Hello/)

  h.logs.length = 0
  Widgets.init({ render: (name, data, next) => next(missing(name)) })
  assert.strictEqual((await render()).html, html)
  await render()
  // Says what to do, once.
  assert.strictEqual(h.logs.filter(([level, text]) => level === 'warn' && text.includes('./nodebb build')).length, 1)
})

test('the widget editor has every form with all its fields without the new templates', async () => {
  // NodeBB saves what the form has, so a field that is missing would be lost.
  const fields = ({ widget, content }) => [widget, [...content.matchAll(/ name="([^"]+)"/g)].map(m => m[1])]

  Widgets.init({ render: built })
  const before = (await h.call(Widgets.getWidgets, [{ widget: 'other' }])).slice(1).map(fields)
  assert.strictEqual(before.length, 11)
  before.forEach(([widget, names]) => assert(names.includes('sid') && names.length > 2, widget))

  Widgets.init({ render: (name, data, next) => next(missing(name)) })
  assert.deepStrictEqual((await h.call(Widgets.getWidgets, [{ widget: 'other' }])).slice(1).map(fields), before)
})

test('another error of a template is not taken for one that is missing', async () => {
  Widgets.init({ render: (name, data, next) => next(new Error('broken')) })
  await assert.rejects(h.call(Widgets.getWidgets, []), /broken/)
})

test('no template gives a warning when it is compiled', async () => {
  const files = fs.readdirSync(views, { recursive: true }).map(String).filter(file => file.endsWith('.tpl'))
  const warnings = []
  const { warn } = console
  console.warn = (...args) => warnings.push(args.join(' '))
  try {
    for (const file of files) await benchpress.precompile(fs.readFileSync(path.join(views, file), 'utf8'), { filename: file })
  } finally {
    console.warn = warn
  }
  assert.deepStrictEqual(warnings, [])
})
