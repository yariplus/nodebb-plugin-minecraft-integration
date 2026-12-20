// plugin.json points only at files that exist, and serves no vendored libraries (#230).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const plugin = require('../plugin.json')

const exists = p => fs.existsSync(path.join(root, p))

test('every file and folder plugin.json names exists', () => {
  const paths = [
    ...plugin.scss,
    ...plugin.acpScss,
    ...plugin.scripts,
    ...plugin.acpScripts,
    ...Object.values(plugin.modules),
    ...Object.values(plugin.staticDirs),
    plugin.templates,
    plugin.languages,
  ]

  for (const p of paths) assert.ok(exists(p), `${p} is missing`)
})

test('no vendored libraries are served', () => {
  assert.strictEqual(plugin.staticDirs.vendor, undefined)
  assert.ok(!exists('public/vendor'))
  assert.ok(Object.values(plugin.modules).every(p => !p.includes('vendor')))
})
