// The widget editor's script knows every widget the plugin registers (#228).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const h = require('./helpers/harness')()

const read = rel => fs.readFileSync(path.join(h.dir, rel), 'utf8')

test('the widget editor previews exactly the registered widgets', () => {
  const script = read('public/js/acp-widgets.js')
  const list = script.slice(script.indexOf('const WIDGETS = ['), script.indexOf(']', script.indexOf('const WIDGETS = [')))
  const inEditor = [...list.matchAll(/'(mi-[\w-]+)'/g)].map(m => m[1]).sort()

  const widgets = read('lib/widgets.js')
  const registered = [...widgets.matchAll(/^\s*\{ widget: '(mi-[\w-]+)'/gm)].map(m => m[1]).sort()
  const previews = widgets.slice(widgets.indexOf('const previews = {'), widgets.indexOf('}', widgets.indexOf('const previews = {')))
  const previewed = [...previews.matchAll(/'(mi-[\w-]+)':/g)].map(m => m[1]).sort()

  assert(registered.includes('mi-vote-list'))
  assert.deepStrictEqual(inEditor, registered)
  assert.deepStrictEqual(previewed, registered)
})

test('the title preview reads the server\'s name from the field the API sends', () => {
  const script = read('public/js/acp-widgets.js')
  const controller = read('lib/controllers/controllers-servers.js')

  assert.match(script, /server\.serverName/)
  assert.match(controller, /\bserverName,/)
  assert.doesNotMatch(script, /\$title\.html\(/)
})
