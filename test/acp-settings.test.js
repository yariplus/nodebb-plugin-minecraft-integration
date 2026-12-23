// The ACP's Settings tab: what it saves and how the plugin reads it back (#195).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const h = require('./helpers/harness')({ realSettings: true })

const { db, stubs } = h
const HASH = 'settings:minecraft-integration'
const Admin = h.load('lib/admin')
const Config = h.load('lib/config')

const acp = fs.readFileSync(path.join(h.dir, 'public/js/acp.js'), 'utf8')

const views = path.join(h.dir, 'public/templates')
const template = name => fs.readFileSync(path.join(views, 'admin', name), 'utf8')

test('the admin search finds no pages that don\'t exist', () => {
  // NodeBB lists every admin template outside a partials folder as a page.
  const listed = fs.readdirSync(path.join(views, 'admin'), { recursive: true })
    .map(file => file.split(path.sep).join('/'))
    .filter(file => file.endsWith('.tpl') && !`/${file}`.includes('/partials/'))
  assert.deepStrictEqual(listed, ['plugins/minecraft-integration.tpl'])
})

test('no widget has the template of another plugin\'s', () => {
  // All plugins' templates are built into one folder, and the last of a name
  // wins: NodeBB's own Chat widget is widgets/chat.tpl too.
  assert(!fs.existsSync(path.join(views, 'widgets')))
  assert(!fs.existsSync(path.join(views, 'admin/partials/widgets')))
})

test('every template that another one or a script names exists', () => {
  const read = file => fs.readFileSync(file, 'utf8')
  const files = (dir, ext) => fs.readdirSync(path.join(h.dir, dir), { recursive: true }).filter(f => f.endsWith(ext)).map(f => path.join(h.dir, dir, f))
  const named = [
    ...files('public/templates', '.tpl').flatMap(f => [...read(f).matchAll(/<!-- IMPORT (\S+)\.tpl -->/g)]),
    ...[...files('lib', '.js'), ...files('public/js', '.js')].flatMap(f => [...read(f).matchAll(/'(admin\/(?:partials|plugins)\/[\w/-]+)(?:\.tpl)?'/g)]),
  ].map(m => m[1])
  assert(named.length > 30)
  // NodeBB's own.
  const core = ['partials/account/header', 'partials/account/footer']
  for (const name of new Set(named)) if (!core.includes(name)) assert(fs.existsSync(path.join(views, `${name}.tpl`)), name)
})

test('settings are kept with settings.load and settings.save, not NodeBB\'s older framework', () => {
  assert.match(acp, /settings\.load\('minecraft-integration', \$form/)
  assert.match(acp, /settings\.save\('minecraft-integration', \$form/)
  assert.doesNotMatch(acp, /settings\.(sync|persist|helper|cfg|registerPlugin)\b/)

  const files = ['library.js', ...fs.readdirSync(path.join(h.dir, 'lib'), { recursive: true }).map(f => path.join('lib', f))]
  for (const file of files.filter(f => f.endsWith('.js'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(h.dir, file), 'utf8'), /src\/settings/, file)
  }
})

test('every setting has a field on the page, by its name', () => {
  const names = [...template('plugins/minecraft-integration.tpl').matchAll(/ name="(\w+)"/g), ...template('partials/minecraft-integration/avatarSelectCDN.tpl').matchAll(/ name="(\w+)"/g)].map(m => m[1])
  for (const cdn of Object.values(Config.cdns)) {
    for (const variable of Object.values(cdn.variables || {})) names.push(variable.field)
  }
  const hidden = ['avatarExpiry', 'pingExpiry']
  for (const key of Object.keys(Config.settings.get())) assert(hidden.includes(key) || names.includes(key), key)
  for (const key of Object.keys(Admin.cleanSettings({}))) assert(names.includes(key), key)
})

test('the form\'s own load and save sockets exist', () => {
  Admin.init()
  const found = [...template('plugins/minecraft-integration.tpl').matchAll(/data-socket-[gs]et="admin\.(\w+)\.(\w+)"/g)]
  assert.strictEqual(found.length, 2)
  for (const [, group, name] of found) assert.strictEqual(typeof stubs['./src/socket.io/admin'][group][name], 'function')
})

test('settings an older version kept as JSON become fields, once', async () => {
  await db.setObject(HASH, {
    v: '0.6.0',
    _: JSON.stringify({
      avatarCDN: 'minotar', customCDN: '', avatarExpiry: 15, pingExpiry: 30, showDisplayNames: 1, showPrefixes: '1', gameNotifications: 0, maxPlayersPerUser: 2, webChatDelay: 1.5, logLevel: 'verbose', avatarVariables: { size: 48, style: 'cube' },
    }),
  })
  await Config.init()

  const stored = await db.getObject(HASH)
  assert.deepStrictEqual(stored, {
    avatarCDN: 'minotar', avatarSize: '48', avatarStyle: 'cube', avatarExpiry: '15', pingExpiry: '30', showDisplayNames: 'on', showPrefixes: 'on', gameNotifications: 'off', maxPlayersPerUser: '2', webChatDelay: '1.5', logLevel: 'verbose',
  })
  assert.strictEqual(stubs['./src/meta'].settings.saves.length, 1)
  assert.strictEqual(Config.settings.get('showDisplayNames'), 1)
  assert.strictEqual(Config.settings.get('gameNotifications'), 0)
  assert.strictEqual(Config.settings.get('allowSharedPlayers'), 1)
  assert.strictEqual(Config.getWebChatDelay(), 1.5)

  // The next start changes nothing.
  await Config.loadSettings()
  assert.deepStrictEqual(await db.getObject(HASH), stored)
  assert.strictEqual(stubs['./src/meta'].settings.saves.length, 1)
  await db.delete(HASH)
})

test('unreadable or missing old settings give the defaults', async () => {
  for (const old of [{ _: '{broken' }, { _: 'null' }, { _: '{"avatarVariables":null,"logLevel":{}}' }, {}]) {
    await db.delete(HASH)
    await db.setObject(HASH, old)
    await Config.loadSettings()
    assert.strictEqual(Config.getAvatarSource(), 'mojang')
    assert.strictEqual(Config.settings.get('logLevel'), 'info')
    assert.strictEqual(Config.settings.get('gameNotifications'), 1)
  }
  await db.delete(HASH)
})

test('a save in another NodeBB process is used here', async () => {
  stubs['./src/pubsub'].publish('action:settings.set.minecraft-integration', { avatarCDN: 'minotar', showPrefixes: 'on' })
  assert.strictEqual(Config.getAvatarSource(), 'minotar')
  assert.strictEqual(Config.settings.get('showPrefixes'), 1)
  await Config.loadSettings()
  assert.strictEqual(Config.getAvatarSource(), 'mojang')
})

test('every admin socket the ACP script calls exists', () => {
  Admin.init()

  const SocketAdmin = stubs['./src/socket.io/admin']
  const called = [
    ...[...acp.matchAll(/socket\.emit\('admin\.(\w+)\.(\w+)'/g)].map(m => [m[1], m[2]]),
    // Those that ask and read call.
    ...[...acp.matchAll(/\b(?:ask|read)\('(\w+)'/g)].map(m => ['MinecraftIntegration', m[1]]),
  ]

  assert(called.length > 14)
  for (const [group, name] of called) {
    assert.strictEqual(typeof (SocketAdmin[group] || {})[name], 'function', `admin.${group}.${name}`)
  }
})

test('saving stores the form\'s fields, applies them at once and keeps settings the tab does not show', async () => {
  await db.setObject(HASH, { avatarExpiry: '15', pingExpiry: '30', showPrefixes: 'on' })
  await Config.loadSettings()

  // As NodeBB's settings module sends the form.
  await h.call(Admin.saveSettings, {
    hash: 'minecraft-integration',
    values: {
      avatarCDN: 'minotar',
      avatarSize: '64',
      avatarStyle: 'bust',
      showPrefixes: 'off',
      showDisplayNames: 'on',
      gameNotifications: 'off',
      maxPlayersPerUser: '3',
      allowSharedPlayers: 'on',
      logLevel: 'debug',
      useDefaultColors: 'on',
      defaultColorMOTD: '#ff0000',
      defaultColorLabels: 'red; background: url(x)',
      webChatDelay: '1.5',
      defaultAvatar: '',
      unknown: 'x',
    },
  })

  const stored = await db.getObject(HASH)
  assert.strictEqual(stored.avatarExpiry, '15')
  assert.strictEqual(stored.pingExpiry, '30')
  assert.strictEqual(stored.showPrefixes, 'off')
  assert.strictEqual(stored.showDisplayNames, 'on')
  assert.strictEqual(stored.unknown, undefined)
  assert.strictEqual(stubs['./src/meta'].settings.saves.at(-1).quiet, true)

  assert.strictEqual(Config.settings.get('showPrefixes'), 0)
  assert.strictEqual(Config.settings.get('gameNotifications'), 0)
  assert.strictEqual(Config.getMaxPlayersPerUser(), 3)
  assert.strictEqual(Config.getWebChatDelay(), 1.5)
  assert.strictEqual(Config.getLogLevel(), 5)
  assert.deepStrictEqual(Config.getDefaultColors(), { colorMOTD: '#ff0000', colorLabels: '', colorText: '' })
  assert.deepStrictEqual(Config.getAvatarVariables(), { size: 64, style: 'bust' })
  assert.strictEqual(Config.getAvatarSource(), 'minotar')

  // The form gets every field back, those never saved with their default.
  const read = await h.call(Admin.getSettings, { hash: 'minecraft-integration' })
  assert.deepStrictEqual([read.avatarSize, read.avatarStyle, read.showPrefixes, read.linkableGroups], ['64', 'bust', 'off', ''])
  await assert.rejects(h.call(Admin.saveSettings, null), /invalid-data/)
})

test('values that are not allowed fall back to the defaults', () => {
  const out = Admin.cleanSettings({ avatarCDN: 'evil', logLevel: 'loud', maxPlayersPerUser: -2, webChatDelay: 'x', defaultAvatar: '<svg>', avatarSize: 'no', avatarStyle: {} })

  assert.strictEqual(out.avatarCDN, 'mojang')
  assert.strictEqual(out.logLevel, 'info')
  assert.strictEqual(out.maxPlayersPerUser, '0')
  assert.strictEqual(out.webChatDelay, '3')
  assert.strictEqual(out.defaultAvatar, '')
  assert.deepStrictEqual([out.avatarSize, out.avatarStyle], ['32', ''])
  // Checkboxes left out are off, except where the form says so.
  assert.strictEqual(out.gameNotifications, 'off')
})

test('the groups servers can link are kept one a line, each once', () => {
  assert.strictEqual(Admin.cleanSettings({ linkableGroups: '  Trusted \r\n\ntrusted\nDonors\n' }).linkableGroups, 'Trusted\nDonors')
  assert.strictEqual(Admin.cleanSettings({ linkableGroups: ['Trusted'] }).linkableGroups, '')
})

test('a page that was open for long saves only what was changed in it', async () => {
  await db.setObject(HASH, { showPrefixes: 'off', webChatDelay: '3', linkableGroups: 'Trusted\nBuilders\nOld' })
  await Config.loadSettings()
  const loaded = await Config.getFields()
  const save = more => h.call(Admin.saveSettings, { values: { ...loaded, ...more, loaded: JSON.stringify(loaded) } })

  // Meanwhile another admin changes a setting, and a group is renamed.
  await Config.saveFields({ showPrefixes: 'on', linkableGroups: 'Veterans\nBuilders\nOld\nAdded' })

  await save({ webChatDelay: '7' })
  const { showPrefixes, webChatDelay, linkableGroups } = await db.getObject(HASH)
  assert.deepStrictEqual([showPrefixes, webChatDelay, linkableGroups], ['on', '7', 'Veterans\nBuilders\nOld\nAdded'])

  // Saved while the fields of another avatar source are still loading.
  await Config.saveFields({ avatarSize: '48', avatarStyle: 'helm' })
  const { avatarSize, avatarStyle, ...rest } = await Config.getFields()
  await h.call(Admin.saveSettings, { values: { ...rest, loaded: JSON.stringify(rest) } })
  const kept = await db.getObject(HASH)
  assert.deepStrictEqual([kept.avatarSize, kept.avatarStyle], ['48', 'helm'])

  await save({ linkableGroups: 'Trusted\nBuilders\nMine' })
  assert.strictEqual((await db.getObject(HASH)).linkableGroups, 'Veterans\nBuilders\nAdded\nMine')
})
