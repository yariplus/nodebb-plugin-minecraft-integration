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
  assert(widget.data.container.includes('&#123;&#123;body&#125;&#125; [[mi:no_data]]'))

  assert.strictEqual(translated, 0)
  assert(widget.html.includes('{{body}} [[mi:no_data]]'), widget.html)
  // The template's own strings, in the visitor's language.
  assert(widget.html.includes(`<strong>${strings.status}</strong>`))
})
