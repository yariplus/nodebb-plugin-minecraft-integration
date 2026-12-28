const {
  db,
  User,
} = require('../nodebb')

const { replaceObject, setSlug, serverConfigsChanged } = require('../servers')
const { getKey, clip } = require('../utils')
const { inOrderAsync } = require('../in-order')
const { changedFields } = require('../form-changes')
const { isServerTrusted, isTrustedSid } = require('../trust')
const { onServerUntrusted } = require('../linked-groups')

const Config = require('../config')

const helpers = require.main.require('./src/controllers/helpers')

// NodeBB lets anyone with the admin:settings privilege open /admin/plugins/*, but only
// administrators call the socket methods this page is made of. Those return the servers' API
// keys, so the page is for administrators too.
async function renderAdminPage (req, res) {
  if (!await User.isAdministrator(req.uid)) return helpers.notAllowed(req, res)

  const variables = Config.cdns[Config.settings.get('avatarCDN')] && Config.cdns[Config.settings.get('avatarCDN')].variables ? Config.cdns[Config.settings.get('avatarCDN')].variables : []
  res.render('admin/plugins/minecraft-integration', { avatar: { variables }, steve: Config.steve })
}

const flag = value => (value === true || value === 1 || value === '1' || value === 'on') ? 1 : 0
const text = (value, max) => typeof value === 'string' ? clip(value.trim(), max) : ''

// The fields of a server's config, as the server editor sends them.
function cleanServerConfig (config) {
  config = config && typeof config === 'object' ? config : {}

  return {
    name: text(config.name, 200),
    address: text(config.address, 300),
    slug: text(config.slug, 100),
    APIKey: text(config.APIKey, 200) || getKey(),
    avatarCDN: Object.prototype.hasOwnProperty.call(Config.cdns, config.avatarCDN) ? config.avatarCDN : '',
    hidePlugins: flag(config.hidePlugins),
    // On unless turned off.
    listPing: config.listPing === undefined ? 1 : flag(config.listPing),
    disable: flag(config.disable),
    // On unless turned off, also for servers saved before it existed.
    trusted: config.trusted === undefined ? 1 : flag(config.trusted),
  }
}

// A new server's id, given by the forum, so that two servers never get the
// same one. Ids are not used again after a server is deleted.
async function allocateSid () {
  for (let tries = 0; tries < 1000; tries++) {
    const sid = String(await db.incrObjectField('mi:global', 'nextSid'))
    const [listed, config] = await Promise.all([
      db.isSortedSetMember('mi:servers', sid),
      db.getObject(`mi:server:${sid}:config`),
    ])

    if (!listed && !config) return sid
  }

  throw new Error('Could not find a free server id.')
}

// A slug is free if no other server that still exists has it.
async function checkSlug (sid, slug) {
  if (!slug) return
  // Older versions took any characters. A server keeps the slug it has.
  if (sid !== null && slug === await db.getObjectField(`mi:server:${sid}:config`, 'slug')) return
  if (!/^[A-Za-z0-9-]{4,}$/.test(slug)) throw new Error('A slug needs at least 4 characters: letters, numbers or dashes.')

  const owner = await db.sortedSetScore('mi:servers:slugs', slug)

  if (owner === null || owner === undefined || String(owner) === sid) return
  if (await db.isSortedSetMember('mi:servers', String(owner))) throw new Error('Slug already used.')
}

// The shortest key a server can be given: the length of those getKey makes,
// which are 80 random bits. The server editor only offers those, but the
// socket call takes any text. A server keeps the shorter key it has.
const MIN_KEY_LENGTH = 16

async function checkKey (sid, key) {
  if (key.length >= MIN_KEY_LENGTH) return
  if (sid !== null && key === text(await db.getObjectField(`mi:server:${sid}:config`, 'APIKey'), 200)) return

  throw new Error(`An API key needs at least ${MIN_KEY_LENGTH} characters. Regenerate makes a new one.`)
}

// Saves a server's config. Without a sid it adds a server, and gives back
// the sid it got: {sid}. loaded is the config the editor was filled with, if
// it was: only what was changed there is saved.
async function saveServerConfig (data) {
  if (!data || !data.config || typeof data.config !== 'object') throw new Error('[[error:invalid-data]]')

  let config = cleanServerConfig(data.config)
  const isNew = data.sid === undefined || data.sid === null || data.sid === ''
  let sid = isNew ? null : String(data.sid)

  if (!isNew && !(/^\d+$/.test(sid) && await db.isSortedSetMember('mi:servers', sid))) throw new Error('There is no server with that id. Reload the page.')

  const stored = !isNew && data.loaded && typeof data.loaded === 'object' ? await db.getObject(`mi:server:${sid}:config`) : null
  let changed = config

  if (stored) {
    changed = changedFields(cleanServerConfig(data.loaded), config)
    config = { ...cleanServerConfig(stored), ...changed }
  }

  await checkSlug(sid, config.slug)
  await checkKey(sid, config.APIKey)

  const wasTrusted = !isNew && await isTrustedSid(sid)

  if (isNew) sid = await allocateSid()

  // Another NodeBB process may save another field at the same time.
  if (!stored) await new Promise((resolve, reject) => replaceObject(`mi:server:${sid}:config`, config, err => (err ? reject(err) : resolve())))
  else if (Object.keys(changed).length) await db.setObject(`mi:server:${sid}:config`, changed)

  if (changed.slug !== undefined) {
    // A server only has one slug, so release the old one.
    await db.sortedSetsRemoveRangeByScore(['mi:servers:slugs'], sid, sid)
    if (config.slug) await new Promise((resolve, reject) => setSlug(sid, config.slug, err => (err ? reject(err) : resolve())))
  }

  // Listed in the order the servers were added.
  if (isNew) await db.sortedSetAdd('mi:servers', Date.now(), sid)

  serverConfigsChanged()

  // In the background: it goes through every player with ranks there.
  if (wasTrusted && !isServerTrusted(config)) onServerUntrusted(sid)

  return { sid, config }
}

function setServerConfig (data, next) {
  inOrderAsync('server-configs', () => saveServerConfig(data)).then(result => next(null, result), err => next(err))
}

module.exports = { renderAdminPage, setServerConfig, cleanServerConfig }
