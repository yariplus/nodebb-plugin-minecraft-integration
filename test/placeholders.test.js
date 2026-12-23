// Placeholder values from the server (#83): the status widget's extra rows
// and placeholders in posts.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db } = h
const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')
const Status = h.load('lib/widgets/status')
const P = h.load('lib/placeholders')

const parse = content => new Promise(resolve => P.parsePost({ postData: { content } }, (err, data) => resolve(data.postData.content)))

test('the status keeps valid placeholders only', async () => {
  db.sortedSetAdd('mi:servers', 0, '0')
  db.setObject('mi:server:0:config', { name: 'S', address: 'x' })
  await h.tick()

  await h.call(C.status, {
    sid: '0', timestamp: Date.now(), players: [], plugins: [], mods: [],
    placeholders: { server_online: 3, vault_eco_balance: '<b>$5</b>', 'bad key!': 'x', nested: { a: 1 } },
  })

  const st = await h.call((d, n) => Servers.getServerStatus('0', n))
  assert.deepStrictEqual(st.placeholders, { server_online: '3', vault_eco_balance: '<b>$5</b>' })
})

test('extra rows fill in placeholders, shown as text', async () => {
  const st = await h.call((d, n) => Servers.getServerStatus('0', n))
  const widget = await h.call(Status.render, { ...st, extraRows: 'Online | %server_online% players\nMoney|%vault_eco_balance%\nnope\n|empty label\nMissing | [%unknown%] a|b' })

  assert.deepStrictEqual(widget.customafterstatus, [
    { label: 'Online', text: '3 players', labelFrom: '', textFrom: '%server_online% players' },
    { label: 'Money', text: '<b>$5</b>', labelFrom: '', textFrom: '%vault_eco_balance%' },
    { label: 'Missing', text: '[] a|b', labelFrom: '', textFrom: '[%unknown%] a|b' },
  ])

  const html = await benchpress.compileRender(fs.readFileSync(path.join(h.dir, 'public/templates/minecraft-integration/widgets/status.tpl'), 'utf8'), widget)
  assert(html.includes('&lt;b&gt;$5') && !html.includes('<b>$5'))
  // What the page fills in again with each status.
  assert(html.includes('data-mi-text="%server_online% players">3 players<'))
})

test('posts show placeholder values, escaped, but not inside code or tags', async () => {
  db.setObject('mi:server:0', { placeholders: JSON.stringify({ server_online: '3', vault_eco_balance: '<b>$1.2k</b>' }) })
  db.setObject('mi:server:1', { placeholders: JSON.stringify({ server_online: '9' }) })
  db.setObject('mi:server:2', { placeholders: 'not json' })
  db.setObject('mi:server:3', { placeholders: JSON.stringify({ server_online: '7' }) })
  db.setObject('mi:server:1:config', { name: 'One', address: 'x' })
  db.setObject('mi:server:2:config', { name: 'Two', address: 'x' })
  db.setObject('mi:server:3:config', { name: 'Off', address: 'x', disable: 1 })
  await h.tick()

  const out = await parse('<p>%mi:server_online% / %mi:1:server_online% %mi:vault_eco_balance% [%mi:nope%] %mi:2:server_online%</p>' +
    '<pre><code>%mi:server_online%</code></pre><p><code>%mi:server_online%</code> <a href="/x?%mi:server_online%">%mi:server_online%</a></p>')

  assert(out.includes('data-mi-sid="0" data-mi-name="server_online">3</span>'))
  assert(out.includes('data-mi-sid="1" data-mi-name="server_online">9</span>'))
  assert(out.includes('&lt;b&gt;$1.2k&lt;/b&gt;') && !out.includes('<b>$1.2k'))
  assert(out.includes('data-mi-name="nope"></span>'))
  assert(out.includes('data-mi-sid="2" data-mi-name="server_online"></span>'))
  assert(out.includes('<code>%mi:server_online%</code></pre>') && out.includes('<p><code>%mi:server_online%</code>'))
  assert(out.includes('href="/x?%mi:server_online%"'))
  assert.strictEqual((out.match(/mi-placeholder/g) || []).length, 6)
})

test('posts without placeholders are left alone, and at most 100 are filled in', async () => {
  assert.strictEqual(await parse('<p>50% off %mi:%</p>'), '<p>50% off %mi:%</p>')

  const many = await parse('<p>' + '%mi:server_online% '.repeat(105) + '</p>')
  assert.strictEqual((many.match(/mi-placeholder/g) || []).length, 100)
})

test('the getPlaceholders socket call answers each valid server', async () => {
  const values = await h.call(P.getPlaceholdersSocket, { sids: ['0', 1, '1', 'x', -1, 2, 3, 44] })

  assert.deepStrictEqual(Object.keys(values).sort(), ['0', '1', '2', '3', '44'])
  assert.strictEqual(values[1].server_online, '9')
  assert.deepStrictEqual(values[2], {})
  // Disabled, and one there is none of.
  assert.deepStrictEqual([values[3], values[44]], [{}, {}])
  assert.deepStrictEqual(await h.call(P.getPlaceholdersSocket, {}), {})
})
