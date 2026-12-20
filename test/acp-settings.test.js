// The ACP's Settings tab: what it saves and how the plugin reads it back (#195).
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const h = require('./helpers/harness')()

const { settings, stubs } = h
const Admin = h.load('lib/admin')
const Config = h.load('lib/config')

const acp = fs.readFileSync(path.join(h.dir, 'public/js/acp.js'), 'utf8')

test('the ACP script does not use the settings helpers NodeBB 4.17 removed', () => {
  assert.doesNotMatch(acp, /settings\.(helper|cfg)\b/)
  assert.doesNotMatch(acp, /\['settings'/)
})

test('every admin socket the ACP script calls exists', () => {
  Admin.init()

  const SocketAdmin = stubs['./src/socket.io/admin']
  const called = [...acp.matchAll(/socket\.emit\('admin\.(\w+)\.(\w+)'/g)].map(m => [m[1], m[2]])

  assert(called.length > 5)
  for (const [group, name] of called) {
    assert.strictEqual(typeof (SocketAdmin[group] || {})[name], 'function', `admin.${group}.${name}`)
  }
})

test('saving keeps settings the tab does not show, and nests the avatar variables', async () => {
  Object.assign(settings, { avatarExpiry: 15, pingExpiry: 30, showPrefixes: 1, logLevel: 'info' })

  const saved = await h.call(Admin.saveSettings, {
    avatarCDN: 'minotar',
    showPrefixes: 0,
    showDisplayNames: 1,
    gameNotifications: 0,
    maxPlayersPerUser: '3',
    allowSharedPlayers: 1,
    logLevel: 'debug',
    useDefaultColors: 1,
    defaultColorMOTD: '#ff0000',
    defaultColorLabels: 'red; background: url(x)',
    webChatDelay: '1.5',
    defaultAvatar: '',
    avatarVariables: { size: '64', style: 'bust' },
  })

  assert.deepStrictEqual(saved, { ...settings })
  assert.strictEqual(settings.avatarExpiry, 15)
  assert.strictEqual(settings.pingExpiry, 30)
  assert.strictEqual(settings.showPrefixes, 0)
  assert.strictEqual(settings.showDisplayNames, 1)
  assert.strictEqual(settings.gameNotifications, 0)
  assert.strictEqual(Config.getMaxPlayersPerUser(), 3)
  assert.strictEqual(Config.getWebChatDelay(), 1.5)
  assert.strictEqual(Config.getLogLevel(), 5)
  assert.deepStrictEqual(Config.getDefaultColors(), { colorMOTD: '#ff0000', colorLabels: '#000000', colorText: '#000000' })
  assert.deepStrictEqual(Config.getAvatarVariables(), { size: 64, style: 'bust' })
  assert.strictEqual(Config.getAvatarSource(), 'minotar')

  const read = await h.call(Admin.getSettings, {})
  assert.deepStrictEqual(read.avatarVariables, { size: 64, style: 'bust' })
})

test('values that are not allowed fall back to the defaults', () => {
  const out = Admin.cleanSettings({ avatarCDN: 'evil', logLevel: 'loud', maxPlayersPerUser: -2, webChatDelay: 'x', defaultAvatar: '<svg>', avatarVariables: 'no' })

  assert.strictEqual(out.avatarCDN, 'mojang')
  assert.strictEqual(out.logLevel, 'info')
  assert.strictEqual(out.maxPlayersPerUser, 0)
  assert.strictEqual(out.webChatDelay, 3)
  assert.strictEqual(out.defaultAvatar, '')
  assert.deepStrictEqual(out.avatarVariables, { size: '', style: '' })
  // Checkboxes left out are off, except where the form says so.
  assert.strictEqual(out.gameNotifications, 0)
})

test('the groups servers can link are kept one a line, each once', () => {
  assert.strictEqual(Admin.cleanSettings({ linkableGroups: '  Trusted \r\n\ntrusted\nDonors\n' }).linkableGroups, 'Trusted\nDonors')
  assert.strictEqual(Admin.cleanSettings({ linkableGroups: ['Trusted'] }).linkableGroups, '')
})
