// Servers say which players are away from the keyboard (minecraft-nodebb-integration#13).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const benchpress = require('benchpressjs')
const h = require('./helpers/harness')()

const { db } = h
const C = h.load('lib/controllers/controllers-servers')
const Servers = h.load('lib/servers')

const status = sid => h.call((d, n) => Servers.getServerStatus(sid, n))

const NOTCH = { name: 'Notch', id: '069a79f4-44e9-4726-a5be-fca90e38aaf5' }
const JEB = { name: 'jeb_', id: '853c80ef-3c37-49fd-aa49-938b674adae6' }

test('players the server reports as away are marked afk', async () => {
  db.sortedSetAdd('mi:servers', 0, '30')
  db.setObject('mi:server:30:config', { name: 'S', address: 'x' })
  await h.tick()

  await h.call(C.status, {
    sid: '30', timestamp: Date.now(), tps: 20, version: '1.21.11', name: 'S', motd: 'm', onlinePlayers: 2, maxPlayers: 10, plugins: [], mods: [],
    players: [{ ...NOTCH, afk: true }, { ...JEB, afk: false }],
  })
  await h.tick(300)
  db.setObjectField('mi:server:30', 'lastPing', Date.now())

  const st = await status('30')
  const afk = Object.fromEntries(st.players.map(player => [player.name, player.afk]))
  assert.deepStrictEqual(afk, { Notch: true, jeb_: false })

  // The avatars of away players are dimmed, and their tooltips say so.
  // NodeBB's tx() translates; here it shows which key it was given.
  benchpress.registerHelper('tx', key => `[[${key}]]`)
  const partial = fs.readFileSync(path.join(h.dir, 'public/templates/partials/playerAvatars.tpl'), 'utf8')
  const html = await benchpress.compileRender(partial, { players: st.players, sid: '30' })
  assert.match(html, /title="Notch \(\[\[mi:afk\]\]\)"[^>]*class="mi-avatar not-responsive mi-afk"/)
  assert.match(html, /title="jeb_"[^>]*class="mi-avatar not-responsive"/)
})

// The page with its card in place, as NodeBB builds it.
const readTemplate = name => fs.readFileSync(path.join(h.dir, `public/templates/${name}.tpl`), 'utf8')
const serverTemplate = () => readTemplate('mi/server').replace('<!-- IMPORT partials/mi-server-card.tpl -->', () => readTemplate('partials/mi-server-card'))

test('the server page marks away players', async () => {
  const page = await new Promise((resolve, reject) => {
    C.getstatus({ params: { sid: '30' } }, { render: (template, data) => resolve(data) }, reject)
  })
  assert.deepStrictEqual(page.players.map(player => [player.name, player.afk]).sort(), [['Notch', true], ['jeb_', false]].sort())

  // NodeBB's tx helper translates as the page renders. Here it leaves the key, to be checked.
  benchpress.registerHelper('tx', key => `[[${key}]]`)
  const html = await benchpress.compileRender(serverTemplate(), page)
  assert.match(html, /mi-afk[^>]*>\s*<img[^>]*avatar\/Notch[\s\S]*?<bdi>Notch<\/bdi> <span class="opacity-75">\(\[\[mi:afk\]\]\)<\/span>/)
  assert(!/jeb_<\/bdi> <span class="opacity-75">/.test(html))
})

test('brackets in what the server page shows stay brackets', async () => {
  db.setObject('mi:server:32:config', { name: 'IPv6', address: '[2001:db8::1]:25565' })
  await h.call(C.status, { sid: '32', timestamp: Date.now(), version: '1.21 [beta] <b>', players: [], plugins: [{ name: 'A [dev]', version: '[1]' }], mods: [] })
  const page = await new Promise((resolve, reject) => {
    C.getstatus({ params: { sid: '32' } }, { render: (template, data) => resolve(data) }, reject)
  })
  const html = (await benchpress.compileRender(serverTemplate(), page))
  assert(!html.includes('&amp;'), html)
  // As a browser shows it.
  const shown = html.replace(/&lsqb;/g, '[').replace(/&rsqb;/g, ']')
  for (const text of ['>[2001:db8::1]:25565<', 'data-clipboard-text="[2001:db8::1]:25565"', '>1.21 [beta] &lt;b&gt;<', '<li>A [dev] <span class="text-muted">[1]</span></li>']) assert(shown.includes(text), text)
})

test('players from a server that does not send afk are not away', async () => {
  db.setObject('mi:server:31:config', { name: 'S', address: 'x' })
  await h.call(C.status, { sid: '31', timestamp: Date.now(), players: [NOTCH], plugins: [], mods: [] })
  await h.tick(300)
  db.setObjectField('mi:server:31', 'lastPing', Date.now())

  const st = await status('31')
  assert.deepStrictEqual(st.players.map(player => player.afk), [false])
})

// #283
test('the server page shows the faces a pocket server sent', async () => {
  db.setObject('mi:server:33:config', { name: 'P', address: 'x' })
  await h.call(C.status, { sid: '33', timestamp: Date.now(), pocket: true, players: [{ id: '0000-pe1', name: 'PocketGuy' }], plugins: [], mods: [] })
  db.setObjectField('mi:server:33', 'lastPing', Date.now())
  const page = await new Promise((resolve, reject) => {
    C.getstatus({ params: { sid: '33' } }, { render: (template, data) => resolve(data) }, reject)
  })
  const html = await benchpress.compileRender(serverTemplate(), page)
  assert(html.includes('/pocketavatar/PocketGuy/64"'), html)
})
