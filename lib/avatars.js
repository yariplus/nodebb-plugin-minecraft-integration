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

// An avatar is fetched again once it is older than the avatar expiry (see
// Config.getAvatarExpiry). Until the new one is stored, the old one is shown.
// Only avatars that nothing has asked for in this long are removed.
const AVATAR_RETENTION = 1000 * 60 * 60 * 24 * 30

// Removes avatars that have not been fetched in AVATAR_RETENTION. Any page
// or picture that shows an avatar fetches it again once it is stale, so these
// are players the forum no longer shows.
function clearOldAvatars (options, next) {
  const max = Date.now() - AVATAR_RETENTION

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

const isStale = fetched => !fetched || Date.now() - fetched > Config.getAvatarExpiry() * 1000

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

// At most this many avatars are fetched at once. The others wait their turn,
// so a page of many players does not set off a burst of requests that Mojang
// or a CDN would refuse.
const MAX_FETCHES = 6
let fetchesRunning = 0
const fetchQueue = []

function takeFetchSlot (start) {
  if (fetchesRunning >= MAX_FETCHES) return fetchQueue.push(start)

  fetchesRunning++
  start(() => {
    fetchesRunning--
    if (fetchQueue.length) takeFetchSlot(fetchQueue.shift())
  })
}

// An avatar whose fetch failed is not fetched again for this long, so that
// Mojang being down does not cost a request for every view. By member.
const RETRY_AFTER_FAILURE = 60 * 1000
const failed = new Map()

function failedRecently (member) {
  const time = failed.get(member)

  if (time && Date.now() - time < RETRY_AFTER_FAILURE) return true

  failed.delete(member)

  return false
}

// Updates that are under way, by member. Requests for the same avatar share one.
const updating = new Map()

// Fetches the avatar from a source and stores it. Calls back with the stored
// base64, or the default mark for a player who has no skin of their own. A
// failed fetch leaves what was stored as it is.
function updateAvatar (name, source, next) {
  const member = avatarMember(source, name)

  if (updating.has(member)) return updating.get(member).push(next)

  updating.set(member, [next])

  const done = (err, base) => {
    const waiting = updating.get(member)
    updating.delete(member)
    waiting.forEach(next => next(err, base))
  }

  if (failedRecently(member)) return done(new Error(`The avatar of ${name} could not be fetched a moment ago.`))

  isKnownPlayer(name, (err, known) => {
    if (!known && !takeUnknownFetch()) return done(new Error('Too many avatar requests for unknown players.'))

    takeFetchSlot(release => fetchAvatar(name, source, (err, buffer) => {
      release()

      if (err) {
        failed.set(member, Date.now())
        Logger.warn(`Could not get the avatar of ${name} from ${source}:`, err)
        return done(err)
      }

      storeAvatar(member, buffer, done)
    }))
  })
}

// Stores a fetched avatar as base64, with the time it was fetched.
function storeAvatar (member, buffer, next) {
  const base = buffer === USE_DEFAULT ? DEFAULT_MARK : buffer.toString('base64')

  async.series([
    async.apply(db.set, `mi:avatar:${member}`, base),
    async.apply(db.sortedSetAdd, 'mi:avatars', Date.now(), member),
  ], err => next(err, base))
}

// Pages that list players wait this long in all for the avatars of the
// players on them that are not stored, then are sent with whatever is stored.
// The fetches that are still under way finish in the background.
const ENSURE_WAIT = 2000

// A page fetches at most this many avatars before it is sent. The avatars of
// any further players are fetched when their pictures are asked for.
const MAX_ENSURE = 100

// After a wait ran out, pages do not wait for avatars for this long.
const SLOW_PAUSE = 60 * 1000
let slowUntil = 0

// Fetches the avatars of these players that are missing or stale, from the
// avatar source given (the forum's own if none), in parallel, so that the
// page that shows them finds them stored. Only the missing ones are waited
// for: a stale one is shown as it is while it is fetched again. Calls back
// when the missing ones are stored or after ENSURE_WAIT, never with an
// error. Returns a promise without a callback.
function ensureAvatars (names, source, next) {
  if (typeof source === 'function') {
    next = source
    source = null
  }

  if (typeof next !== 'function') return new Promise(resolve => ensureAvatars(names, source, resolve))

  source = Config.getAvatarSource(source)
  names = [...new Set((Array.isArray(names) ? names : []).filter(isValidName))]

  if (!names.length) return next()

  const members = names.map(name => avatarMember(source, name))

  db.sortedSetScores('mi:avatars', members, (err, fetched) => {
    if (err) {
      Logger.error('Could not read the avatar list:', err)
      return next()
    }

    const fetch = names.map((name, i) => ({ name, missing: !fetched[i] }))
      .filter(({ name, missing }, i) => (missing || isStale(fetched[i])) && !failedRecently(members[i]))
      .sort((a, b) => b.missing - a.missing)
      .slice(0, MAX_ENSURE)

    fetch.filter(({ missing }) => !missing).forEach(({ name }) => updateAvatar(name, source, () => {}))

    const needed = fetch.filter(({ missing }) => missing).map(({ name }) => name)

    if (!needed.length) return next()

    let finished = false
    let left = needed.length

    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      next()
    }

    const timer = setTimeout(() => {
      Logger.verbose(`Sent a page before ${left} of ${needed.length} avatars were fetched.`)
      slowUntil = Date.now() + SLOW_PAUSE
      finish()
    }, Date.now() < slowUntil ? 0 : ENSURE_WAIT)

    needed.forEach(name => updateAvatar(name, source, () => {
      if (--left === 0) finish()
    }))
  })
}

// The same for a list shown with a server, from that server's avatar source.
function ensureServerAvatars (sid, names, next) {
  if (typeof next !== 'function') return new Promise(resolve => ensureServerAvatars(sid, names, resolve))

  // Required here: servers.js is loaded after this module.
  require('./servers').getServerAvatarSource(sid, (err, source) => {
    if (err) return next()

    ensureAvatars(names, source, next)
  })
}

// data: {name, source}. The name may be an entry of getAvatarList.
function refreshAvatar (data, next) {
  const { name, source: asked } = splitMember(data)

  if (!isValidName(name)) return next(new Error('Not a Minecraft name.'))

  const source = Config.getAvatarSource(asked)

  failed.delete(avatarMember(source, name))

  updateAvatar(name, source, (err, base) => {
    if (err) return next(err)

    next(null, {base64: base === DEFAULT_MARK ? Config.getDefaultAvatar().toString('base64') : base})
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
// are not served any more, and go with the others after AVATAR_RETENTION.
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

// The player's avatar from a source: {buffer, base, modified}. A stored
// avatar is answered at once, and fetched again in the background when it is
// stale. Only one that was never stored is waited for.
// source: an avatar source, as a server can have set. Without one, or with
// one that is not known, the forum's own source is used.
function getAvatarBase (name, source, callback) {
  if (typeof source === 'function') {
    callback = source
    source = null
  }

  if (!isValidName(name)) return callback(new Error('Not a Minecraft name.'))

  source = Config.getAvatarSource(source)

  const member = avatarMember(source, name)

  const answer = (base, modified) => {
    if (base === DEFAULT_MARK) base = Config.getDefaultAvatar().toString('base64')

    callback(null, {
      buffer: Buffer.from(base, 'base64'),
      base,
      modified: new Date(modified || Date.now()).toUTCString(),
    })
  }

  async.parallel({
    base: async.apply(db.get, `mi:avatar:${member}`),
    modified: async.apply(db.sortedSetScore, 'mi:avatars', member),
  }, (err, results) => {
    if (err) return callback(err)

    const { base, modified } = results

    if (base) {
      if (isStale(modified)) updateAvatar(name, source, () => {})

      return answer(base, modified)
    }

    updateAvatar(name, source, (err, base) => {
      if (err || !base) return callback(err || new Error(`No avatar for ${name}`))

      answer(base, Date.now())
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

    // A player who has no skin of their own is shown the default avatar.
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
        if (err && err.noSkin) return steve()
        if (err) return next(err)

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

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function transform (cdn, size, response, body, next) {
  if (response.statusCode !== 200) return next(new Error('Skin server is down.'))

  if (Config.cdns[cdn] && Config.cdns[cdn].transform) {
    Config.cdns[cdn].transform(body, size, next)
  } else if (!Buffer.isBuffer(body) || !body.subarray(0, 8).equals(PNG_SIGNATURE)) {
    // Stored as it is, so it must be a picture the browser can show.
    next(new Error('The CDN did not send a PNG.'))
  } else {
    next(null, body)
  }
}

module.exports = {
  AVATAR_RETENTION,
  DEFAULT_MARK,
  isValidName,
  isKnownPlayer,
  takeUnknownFetch,
  clearOldAvatars,
  ensureAvatars,
  ensureServerAvatars,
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
