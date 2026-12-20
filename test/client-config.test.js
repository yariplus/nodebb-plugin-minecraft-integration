// What every page sends of the plugin's settings (#220).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const Hooks = h.load('lib/hooks')

const get = () => h.call(Hooks.filter.config.get, {})

test('only the client\'s debug flag is sent, not the settings', async () => {
  h.settings.defaultAvatar = 'iVBORw0KGgo='
  h.settings.logLevel = 'info'

  assert.deepStrictEqual((await get()).MinecraftIntegration, { debug: false })

  h.settings.logLevel = 'debug'
  assert.deepStrictEqual((await get()).MinecraftIntegration, { debug: true })
})
