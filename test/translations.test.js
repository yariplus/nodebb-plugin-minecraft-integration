// Every [[mi:key]] the plugin uses is in the language file (#234).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const strings = require('../public/language/en-US/mi.json')

function files (dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const rel = path.join(dir, entry.name)
    return entry.isDirectory() ? files(rel) : [rel]
  })
}

test('every translation key in the code and templates exists', () => {
  const sources = ['library.js', ...files('lib'), ...files('public/js'), ...files('public/templates')]
  const missing = []

  for (const file of sources) {
    const text = fs.readFileSync(path.join(root, file), 'utf8')
    // [[mi:key]], [[mi:key, args]] and tx("mi:key"). Keys built at run time,
    // such as '[[mi:acp_state_' + kind + ']]', end in an underscore and are skipped.
    const keys = [...text.matchAll(/\[\[mi:([\w-]+)(?=[\],])|tx\(["']mi:([\w-]+)["']/g)].map(m => m[1] || m[2])

    for (const key of keys) if (!(key in strings)) missing.push(`${file}: mi:${key}`)
  }

  assert.deepStrictEqual(missing, [])
})
