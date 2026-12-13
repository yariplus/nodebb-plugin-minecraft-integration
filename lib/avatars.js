// Avatars Model

const {
  async,
  db,
  request,
} = require('./nodebb')
const Logger = require('./logger')

const { getUuidFromName } = require('./players')
const { getSkinUrl } = require('./utils')

const Config = require('./config')

// Removes avatars that were fetched longer ago than the avatar expiry,
// both from the list and from storage.
function clearOldAvatars (options, next) {
  const max = Date.now() - Config.getAvatarExpiry() * 1000

  db.getSortedSetRangeByScore('mi:avatars', 0, -1, 0, max, (err, names) => {
    if (err) Logger.error('Could not remove old avatars:', err)
    if (err || !names || !names.length) return typeof next === 'function' ? next() : null

    async.series([
      async.apply(db.deleteAll, names.map(name => `mi:avatar:${name}`)),
      async.apply(db.sortedSetRemove, 'mi:avatars', names),
    ], err => {
      if (err) Logger.error('Could not remove old avatars:', err)
      if (typeof next === 'function') next()
    })
  })
}

// A Minecraft name, with the prefix some Bedrock bridges put in front of it.
const isValidName = name => typeof name === 'string' && /^[.*]?[A-Za-z0-9_]{1,16}$/.test(name)

// Fetches for names the forum has never seen on a server are limited, so
// that a caller making up names cannot make the forum send a request for
// each one. Counted per NodeBB process.
const UNKNOWN_FETCHES_PER_MINUTE = 10
let unknownFetches = []

function takeUnknownFetch () {
  const now = Date.now()

  unknownFetches = unknownFetches.filter(time => now - time < 60 * 1000)

  if (unknownFetches.length >= UNKNOWN_FETCHES_PER_MINUTE) return false

  unknownFetches.push(now)

  return true
}

// True for a player that a Minecraft server has reported to the forum.
function isKnownPlayer (name, next) {
  db.getObjectField(`mi:name:${name}`, 'uuid', (err, id) => {
    if (err || !id) return next(null, false)

    db.exists(`yuuid:${id}`, (err, exists) => next(null, !err && !!exists))
  })
}

// Fetches that are under way, by name. Requests for the same name share one.
const fetching = new Map()

function fetchAvatarOnce (name, source, next) {
  const key = `${source}:${name}`

  if (fetching.has(key)) return fetching.get(key).push(next)

  fetching.set(key, [next])

  const done = (err, buffer) => {
    const waiting = fetching.get(key)
    fetching.delete(key)
    waiting.forEach(next => next(err, buffer))
  }

  isKnownPlayer(name, (err, known) => {
    if (!known && !takeUnknownFetch()) return done(new Error('Too many avatar requests for unknown players.'))

    fetchAvatar(name, source, done)
  })
}

// data: {name, source}. The name may be an entry of getAvatarList.
function refreshAvatar (data, next) {
  const { name, source } = splitMember(data)

  deleteAvatar(data, err => {
    getAvatarBase(name, source, (err, data) => {
      if (err) return next(err)

      next(null, {base64: data.base})
    })
  })
}

function deleteAvatar (data, next) {
  if (!data || !data.name) return next(new Error('deleteAvatar() no name passed.'))

  const { name, source } = splitMember(data)

  // Out of the list of fetch times, so the next request fetches it again.
  db.sortedSetRemove('mi:avatars', avatarMember(Config.getAvatarSource(source), name))

  next()
}

// {name, source} from data that has them apart, or together in the name as
// "source:name".
function splitMember (data) {
  const parts = String((data && data.name) || '').split(':')

  return parts.length > 1 ? { source: parts[0], name: parts.slice(1).join(':') } : { source: data && data.source, name: parts[0] }
}

function resetAvatars (data, callback) {
  getAvatarList((err, avatarList) => {
    async.each(avatarList, (player, next) => {
      const key = `mi:avatar:${player}`

      db.delete(key)
      db.sortedSetRemove('mi:avatars', player)

      next()
    }, err => {
      callback(err)
    })
  })
}

function setAvatar (data) {
}

function getAvatarList (next) {
  db.getSortedSetRange('mi:avatars', 0, -1, (err, list) => {
    next(err, list ? list.sort() : [])
  })
}

// The stored avatars: [{name, source, member}], by name.
// Avatars stored before sources were part of the key have no source. They
// are not served any more and go when they expire.
function getAvatarEntries (next) {
  getAvatarList((err, list) => {
    next(err, list.map(member => {
      const parts = member.split(':')

      return parts.length > 1 ? { member, source: parts[0], name: parts.slice(1).join(':') } : { member, source: '', name: member }
    }).sort((a, b) => a.name.localeCompare(b.name)))
  })
}

// Fetched in place of an avatar when the player has none. It is stored as a
// mark and not as a picture, so that a change of the default avatar in the
// settings also reaches the players who already have it.
const USE_DEFAULT = Buffer.from('default')
const DEFAULT_MARK = 'default'

// What an avatar is stored under: the source it came from, then the name.
// A name has no colon in it, so the two cannot run together. The same
// string is the avatar's entry in the list of fetch times, 'mi:avatars'.
const avatarMember = (source, name) => `${source}:${name}`

// Get the avatar base64 from the database.
// source: an avatar source, as a server can have set. Without one, or with
// one that is not known, the forum's own source is used.
function getAvatarBase (name, source, callback) {
  if (typeof source === 'function') {
    callback = source
    source = null
  }

  if (!isValidName(name)) return callback(new Error('Not a Minecraft name.'))

  source = Config.getAvatarSource(source)

  // Database keys used.
  const member = avatarMember(source, name)
  const keyBase = `mi:avatar:${member}`
  const keySorted = 'mi:avatars'

  // Store a fetched avatar binary as base64 and update fetch time.
  function storeAvatar (avatar, next) {
    // Convert buffer to a base64.
    avatar = avatar === USE_DEFAULT ? DEFAULT_MARK : avatar.toString('base64')

    // Update the avatar fetch time.
    db.sortedSetAdd(keySorted, Date.now(), member)

    // Set base64.
    db.set(keyBase, avatar, err => next(err, avatar))
  }

  // Get fetch time.
  // If old or null, Fetch avatar and update fetch time.
  // If different, Set modified.
  async.parallel({
    base: async.apply(db.get, keyBase),
    modified: async.apply(db.sortedSetScore, keySorted, member),
  }, (err, results) => {
    if (err) return callback(err)

    let { base, modified } = results
    let buffer

    async.waterfall([
      next => {
        if (base && modified && Date.now() - modified <= 1000 * 60 * 10) return next(null, false)

        // An avatar that could not be refreshed is used as it is.
        fetchAvatarOnce(name, source, (err, buffer) => (err && base ? next(null, false) : next(err, buffer)))
      },
      (_buffer, next) => {
        if (_buffer) {
          buffer = _buffer || Buffer.from(base, 'base64')
          storeAvatar(buffer, next)
        } else {
          next(null, base)
        }
      },
      (_base, next) => {
        base = _base
        modified = modified ? new Date(modified).toUTCString() : new Date().toUTCString()
        next()
      }
    ], err => {
      // Nothing stored and nothing fetched.
      if (err || !base) return callback(err || new Error(`No avatar for ${name}`))

      if (base === DEFAULT_MARK) base = Config.getDefaultAvatar().toString('base64')

      callback(null, {
        buffer: Buffer.from(base, 'base64'),
        base,
        modified,
      })
    })
  })
}

function getPocketAvatarFullBase (name, callback) {
  // Database keys used.
  const keyBase = `mi:pocketavatar:${name}`
  const keySorted = 'mi:pocketavatars'

  async.parallel({
    base: async.apply(db.getObjectField, keyBase, 'full'),
    modified: async.apply(db.sortedSetScore, keySorted, name),
  }, (err, results) => {
    if (err) return callback(err)

    if (!results.base) {
      Logger.verbose(`Did not receive a skin from a server for ${name}, using the Steve skin.`)
      results.base = Config.steve
    }

    callback(null, results)
  })
}

function getPocketAvatarBase (name, callback) {
  // Database keys used.
  const keyBase = `mi:pocketavatar:${name}`
  const keySorted = 'mi:pocketavatars'

  async.parallel({
    base: async.apply(db.getObjectField, keyBase, 'avatar'),
    modified: async.apply(db.sortedSetScore, keySorted, name),
  }, (err, results) => {
    if (err) return callback(err)

    if (!results.avatar) {
      getPocketAvatarFullBase(name, (err, results) => {
        if (err || results.base === Config.steve) return callback(err, results)

        Config.pocket.transformAvatar(results.base, 64, (err, base) => {
          if (err) return callback(err)

          db.setObjectField(keyBase, 'avatar', base)

          callback(null, {base, modified: results.modified})
        })
      })
    } else {
      callback(null, results)
    }
  })
}

function storePocketAvatar (name, base) {
  // Database keys used.
  const keyBase = `mi:pocketavatar:${name}`
  const keySorted = 'mi:pocketavatars'

  // Update the avatar fetch time.
  db.sortedSetAdd(keySorted, Date.now(), name)

  // Set base64.
  db.delete(keyBase, err => {
    if (err) return Logger.error(`Could not store the skin of ${name}:`, err)
    db.setObjectField(keyBase, 'full', base, err => {
      if (err) return Logger.error(`Could not store the skin of ${name}:`, err)
    })
  })
}

// Gets the avatar from a source.
function fetchAvatar (name, cdn, next) {
  Logger.verbose(`Getting the avatar of ${name} from ${cdn}`)
  async.parallel({
    url: async.apply(Config.getAvatarUrl, {name, cdn}), // The full url for the avatar.
    id: async.apply(getUuidFromName, name) // We need this for cdns that use uuids.
  }, (err, payload) => {
    if (err) return next(err)

    const steve = () => next(null, USE_DEFAULT)
    const size = Config.getAvatarVariables(cdn).size
    const useMojang = cdn === 'mojang'

    // Fetches the skin straight from Mojang and crops the face out of it.
    const fetchFromMojang = () => {
      async.waterfall([
        async.apply(getSkinUrl, payload.id),
        (url, next) => {
          Logger.verbose(`Fetching skin from Mojang: ${url}`)
          request({url, encoding: null}, next)
        },
        (response, body, next) => {
          if (response.statusCode !== 200) return next(new Error('Skin server is down.'))

          Config.cdns['mojang'].transform(body, size, next)
        }
      ], (err, avatar) => {
        if (err) {
          Logger.warn(`Could not get the skin of ${name} from Mojang:`, err)

          return steve()
        }

        next(null, Buffer.from(avatar))
      })
    }

    if (useMojang) return fetchFromMojang()

    const url = payload.url.replace('{uuid}', payload.id)

    Logger.verbose(`Fetching avatar from CDN: ${url}`)

    async.waterfall([
      async.apply(request, {url, encoding: null}),
      (response, body, next) => transform(cdn, size, response, body, next)
    ], (err, avatar) => {
      if (err) {
        Logger.warn(`Could not get the avatar of ${name} from the CDN ${cdn}, using the Mojang skin:`, err)

        return fetchFromMojang()
      }

      next(null, Buffer.from(avatar))
    })
  })
}

function transform (cdn, size, response, body, next) {
  if (response.statusCode !== 200) return next(new Error('Skin server is down.'))

  if (Config.cdns[cdn] && Config.cdns[cdn].transform) {
    Config.cdns[cdn].transform(body, size, next)
  } else {
    next(null, body)
  }
}

module.exports = {
  DEFAULT_MARK,
  isValidName,
  isKnownPlayer,
  takeUnknownFetch,
  clearOldAvatars,
  refreshAvatar,
  deleteAvatar,
  resetAvatars,
  setAvatar,
  getAvatarList,
  getAvatarEntries,
  getAvatarBase,
  getPocketAvatarFullBase,
  getPocketAvatarBase,
  storePocketAvatar,
}
