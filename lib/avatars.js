// Avatars Model

const {
  async,
  db,
  request,
} = require('./nodebb')
const Logger = require('./logger')

const { getUuidFromName } = require('./players')
const { getSkinUrl } = require('./utils')
const { pngSize, checkPicture, decodeBase64Png, MAX_PICTURE_BYTES } = require('./pictures')
const { drawInTurn } = require('./drawing')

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
// each one. Counted per NodeBB process, in three budgets: one for the
// pictures visitors ask for by name, one for the players looked up through
// the API, and one for the players the forum's own pages list, so that
// visitors cannot use up the one the pages need.
const UNKNOWN_FETCHES_PER_MINUTE = { request: 10, lookup: 10, page: 30 }
const unknownFetches = { request: [], lookup: [], page: [] }

// budget: 'request', 'lookup' or 'page'.
function takeUnknownFetch (budget = 'request') {
  const now = Date.now()
  const list = unknownFetches[budget] = unknownFetches[budget].filter(time => now - time < 60 * 1000)

  if (list.length >= UNKNOWN_FETCHES_PER_MINUTE[budget]) return false

  list.push(now)

  return true
}

// True for a player that a Minecraft server has reported to the forum, or
// that is linked to a forum user.
function isKnownPlayer (name, next) {
  async.parallel({
    looked: async.apply(db.getObjectField, `mi:name:${name}`, 'uuid'),
    seen: async.apply(db.getObjectField, 'mi:players:seen:byname', String(name).toLowerCase()),
  }, (err, ids) => {
    if (err) return next(null, false)

    const candidates = [...new Set([ids.looked, ids.seen].filter(Boolean))]

    if (!candidates.length) return next(null, false)

    async.parallel({
      seen: async.apply(db.sortedSetScores, 'mi:players:seen', candidates),
      linked: async.apply(db.exists, candidates.map(id => `yuuid:${id}`)),
    }, (err, found) => {
      if (err) return next(null, false)

      next(null, candidates.some((id, i) => found.seen[i] || found.linked[i]))
    })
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

// How long to wait before retrying a failed avatar fetch, so an outage at
// Mojang doesn't trigger a request on every page view. Keyed by member.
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
// base64, or the default marker for a player without a custom skin. If the
// fetch fails, the stored avatar is left untouched.
// budget: which rate limit to use for unknown players (see
// takeUnknownFetch). Omit it for admin-initiated fetches.
function updateAvatar (name, source, budget, next) {
  const member = avatarMember(source, name)

  if (updating.has(member)) return updating.get(member).push(next)

  updating.set(member, [next])

  const done = (err, base) => {
    const waiting = updating.get(member)
    updating.delete(member)
    waiting.forEach(next => next(err, base))
  }

  if (failedRecently(member)) return done(new Error(`The avatar of ${name} failed recently, try again later.`))

  isKnownPlayer(name, (err, known) => {
    if (!known && budget && !takeUnknownFetch(budget)) return done(new Error('Too many avatar requests for unknown players.'))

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

// A page starts at most this many fetches. The avatars of any further
// players are fetched when their pictures are asked for.
const MAX_ENSURE = 100

// Starts fetching the avatars of these players that are missing or stale,
// from the avatar source given (the forum's own if none), so that they are
// stored when their pictures are asked for. Returns at once: pages do not
// wait for avatars.
function ensureAvatars (names, source) {
  source = Config.getAvatarSource(source)
  names = [...new Set((Array.isArray(names) ? names : []).filter(isValidName))]

  if (!names.length) return

  const members = names.map(name => avatarMember(source, name))

  db.sortedSetScores('mi:avatars', members, (err, fetched) => {
    if (err) return Logger.error('Could not read the avatar list:', err)

    names.map((name, i) => ({ name, missing: !fetched[i] }))
      .filter(({ name, missing }, i) => (missing || isStale(fetched[i])) && !failedRecently(members[i]))
      .sort((a, b) => b.missing - a.missing)
      .slice(0, MAX_ENSURE)
      .forEach(({ name }) => updateAvatar(name, source, 'page', () => {}))
  })
}

// The same for a list shown with a server, from that server's avatar source.
function ensureServerAvatars (sid, names) {
  // Lazy require to avoid a circular dependency with servers.js.
  require('./servers').getServerAvatarSource(sid, (err, source) => {
    if (!err) ensureAvatars(names, source)
  })
}

// data: {name, source}. The name may be an entry of getAvatarList.
function refreshAvatar (data, next) {
  const { name, source: asked } = splitMember(data)

  if (!isValidName(name)) return next(new Error('Not a Minecraft name.'))

  const source = Config.getAvatarSource(asked)

  failed.delete(avatarMember(source, name))

  updateAvatar(name, source, null, (err, base) => {
    if (err) return next(err)

    next(null, {base64: base === DEFAULT_MARK ? Config.getDefaultAvatar().toString('base64') : base})
  })
}

// Forgets stored avatars. They are fetched again when they are next asked for.
function removeAvatars (members, next) {
  async.series([
    async.apply(db.deleteAll, members.map(member => `mi:avatar:${member}`)),
    async.apply(db.sortedSetRemove, 'mi:avatars', members),
  ], err => next(err))
}

function deleteAvatar (data, next) {
  if (!data || !data.name) return next(new Error('deleteAvatar() no name passed.'))

  const { name, source } = splitMember(data)

  const members = [avatarMember(Config.getAvatarSource(source), name)]
  // One listed without a source, see getAvatarEntries.
  if (!source) members.push(name)

  removeAvatars(members, next)
}

// {name, source} from data that has them apart, or together in the name as
// "source:name".
function splitMember (data) {
  const parts = String((data && data.name) || '').split(':')

  return parts.length > 1 ? { source: parts[0], name: parts.slice(1).join(':') } : { source: data && data.source, name: parts[0] }
}

function resetAvatars (data, callback) {
  getAvatarList((err, avatarList) => {
    if (err) return callback(err)

    const batches = []
    for (let i = 0; i < avatarList.length; i += 500) batches.push(avatarList.slice(i, i + 500))
    async.eachSeries(batches, removeAvatars, err => {
      if (err) return callback(err)
      // The Mojang source draws its avatars from the stored skins.
      require('./skins').clearOldSkins(Date.now(), callback)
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

// The stored avatars with their pictures: [{member, name, source, base64}],
// by name. A player stored as having no avatar gets the default avatar.
// data: {start, count} for a part of the list, or nothing for all of it.
function listAvatars (data, next) {
  getAvatarEntries((err, entries) => {
    if (err) return next(err)

    const start = Math.max(0, parseInt(data && data.start, 10) || 0)
    const count = parseInt(data && data.count, 10)

    if (count > 0) entries = entries.slice(start, start + count)

    async.mapLimit(entries, 20, (entry, next) => db.get(`mi:avatar:${entry.member}`, next), (err, bases) => {
      if (err) return next(err)

      next(null, entries.map((entry, i) => ({
        member: entry.member,
        name: entry.name,
        source: entry.source,
        base64: bases[i] === DEFAULT_MARK ? Config.getDefaultAvatar().toString('base64') : bases[i],
      })).filter(avatar => avatar.base64))
    })
  })
}

// Fetched in place of an avatar when the player has none. It is stored as a
// mark and not as a picture, so that a change of the default avatar in the
// settings also reaches the players who already have it.
const USE_DEFAULT = Buffer.from('default')
const DEFAULT_MARK = 'default'

// What an avatar is stored under: the source it came from, then the name.
// Names never contain a colon, so the key is unambiguous. The same string
// is used as the member in the 'mi:avatars' fetch-time set.
const avatarMember = (source, name) => `${source}:${name}`

// The player's stored avatar from a source: {buffer, base, modified}. A
// stale one is fetched again in the background. One that is not stored is
// fetched in the background, and the callback gets an error at once.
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
      if (isStale(modified)) updateAvatar(name, source, 'request', () => {})

      return answer(base, modified)
    }

    updateAvatar(name, source, 'request', () => {})

    callback(new Error(`The avatar of ${name} is not stored yet.`))
  })
}

// The skin a pocket (Bedrock) server sent for the player: {base, modified},
// or an error if it sent none.
function getPocketAvatarFullBase (name, callback) {
  if (!isPocketName(name)) return callback(new Error('Not a player name.'))

  async.parallel({
    base: async.apply(db.getObjectField, `mi:pocketavatar:${name}`, 'full'),
    modified: async.apply(db.sortedSetScore, 'mi:pocketavatars', name),
  }, (err, results) => {
    if (err) return callback(err)
    if (!results.base) return callback(new Error(`No skin was sent for ${name}.`))

    callback(null, results)
  })
}

// Marks a skin the face could not be drawn from, so that it is not tried
// again for every request. A new skin from the server clears it.
const NOT_A_SKIN = 'not-a-skin'

// The pocket player's face as a 64 pixel PNG: {base, modified}. Drawn from
// the skin the server sent, once, and stored with it. An error if no skin
// was sent, it is not a picture of a skin, or too many wait to be drawn.
// ip: the address of the visitor who asks, see drawing.js.
function getPocketAvatarBase (name, callback, ip) {
  if (!isPocketName(name)) return callback(new Error('Not a player name.'))

  const keyBase = `mi:pocketavatar:${name}`

  async.parallel({
    base: async.apply(db.getObjectField, keyBase, 'avatar'),
    modified: async.apply(db.sortedSetScore, 'mi:pocketavatars', name),
  }, (err, results) => {
    if (err) return callback(err)
    if (results.base === NOT_A_SKIN) return callback(new Error(`The skin sent for ${name} is not a skin.`))
    if (results.base) return callback(null, results)

    getPocketAvatarFullBase(name, (err, skin) => {
      if (err) return callback(err)

      const drawFace = next => Config.pocket.transformAvatar(skin.base, 64, (err, base) => {
        // The server may have sent another skin while this one waited.
        db.sortedSetScore('mi:pocketavatars', name, (_err, modified) => {
          if (!_err && modified === skin.modified) db.setObjectField(keyBase, 'avatar', err ? NOT_A_SKIN : base)

          next(err, {base, modified: skin.modified})
        })
      })

      drawInTurn(`pocket:${name}:${skin.modified}`, ip, drawFace, callback)
    })
  })
}

// The names pocket servers give their players: any text a name can be,
// without the characters that would break the address of their picture.
const isPocketName = name => typeof name === 'string' && /^[^\u0000-\u001f\u007f/\\?#%:]{1,32}$/.test(name)

// The most a skin a pocket server sends may be. A 128 pixel skin is at most
// about 65 KB as a PNG. Skins are kept for this many players, the ones sent
// longest ago removed first.
const MAX_POCKET_SKIN_BYTES = 96 * 1024
const MAX_POCKET_SKINS = 2000

// Stores the skin a pocket server sent for a player, in place of the one
// before and the face drawn from it. Only a PNG of a size a skin can be is
// stored. next, if given, is called once it is stored, and never with an
// error.
function storePocketAvatar (name, base, next) {
  next = typeof next === 'function' ? next : () => {}

  const skin = isPocketName(name) ? decodeBase64Png(base, MAX_POCKET_SKIN_BYTES) : null

  if (!skin) {
    Logger.verbose(`The skin sent for ${isPocketName(name) ? name : 'a player'} is not a PNG of a skin's size, and was not stored.`)
    return next()
  }

  const keyBase = `mi:pocketavatar:${name}`

  async.series([
    async.apply(db.sortedSetAdd, 'mi:pocketavatars', Date.now(), name),
    async.apply(db.delete, keyBase),
    async.apply(db.setObjectField, keyBase, 'full', skin.toString('base64')),
    async.apply(pruneOldPocketAvatars, MAX_POCKET_SKINS),
  ], err => {
    if (err) Logger.error(`Could not store the skin of ${name}:`, err)
    next()
  })
}

// Removes the skins pocket servers sent beyond the newest `keep`, and those
// not sent again in AVATAR_RETENTION.
function pruneOldPocketAvatars (keep, next) {
  if (typeof keep === 'function') [keep, next] = [MAX_POCKET_SKINS, keep]
  next = typeof next === 'function' ? next : () => {}

  async.parallel({
    extra: async.apply(db.getSortedSetRevRange, 'mi:pocketavatars', keep, -1),
    old: async.apply(db.getSortedSetRangeByScore, 'mi:pocketavatars', 0, -1, '-inf', Date.now() - AVATAR_RETENTION),
  }, (err, found) => {
    if (err) return next(err)

    const names = [...new Set([...(found.extra || []), ...(found.old || [])])]
    if (!names.length) return next()

    async.series([
      async.apply(db.deleteAll, names.map(name => `mi:pocketavatar:${name}`)),
      async.apply(db.sortedSetRemove, 'mi:pocketavatars', names),
    ], err => next(err))
  })
}

// Names that Bedrock bridges such as Floodgate give their players. Mojang
// has no such players.
const isBedrockName = name => /^[.*]/.test(name)

// Gets the avatar from a source.
function fetchAvatar (name, cdn, next) {
  Logger.verbose(`Getting the avatar of ${name} from ${cdn}`)

  // A player who has no skin of their own is shown the default avatar.
  const steve = () => next(null, USE_DEFAULT)
  const size = Config.getAvatarVariables(cdn).size
  const useMojang = cdn === 'mojang'

  // Fetches the skin straight from Mojang and crops the face out of it.
  const fetchFromMojang = () => {
    if (isBedrockName(name)) return steve()

    async.waterfall([
      async.apply(getUuidFromName, name),
      async.apply(getSkinUrl),
      (url, next) => {
        Logger.verbose(`Fetching skin from Mojang: ${url}`)
        request({url, encoding: null, maxBytes: MAX_PICTURE_BYTES}, next)
      },
      (response, body, next) => {
        if (response.statusCode !== 200) return next(new Error('Skin server is down.'))

        checkPicture(body, err => err ? next(err) : Config.cdns['mojang'].transform(body, size, next))
      }
    ], (err, avatar) => {
      if (err && err.noSkin) return steve()
      if (err) return next(err)

      next(null, Buffer.from(avatar))
    })
  }

  if (useMojang) return fetchFromMojang()

  Config.getAvatarUrl({name, cdn}, (err, url) => {
    if (err) return next(err)

    // Only sources whose URL has the player's id need it from Mojang.
    const needsId = url.includes('{uuid}')

    if (needsId && isBedrockName(name)) return steve()

    const getId = needsId ? async.apply(getUuidFromName, name) : next => next(null, null)

    async.waterfall([
      getId,
      (id, next) => {
        const full = needsId ? url.replace('{uuid}', id) : url

        Logger.verbose(`Fetching avatar from CDN: ${full}`)

        request({url: full, encoding: null, maxBytes: MAX_PICTURE_BYTES}, next)
      },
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

  checkPicture(body, err => {
    if (err) return next(err)

    if (Config.cdns[cdn] && Config.cdns[cdn].transform) {
      Config.cdns[cdn].transform(body, size, next)
    } else {
      // Stored unchanged: a PNG, as checkPicture made sure, which the
      // browser can display.
      next(null, body)
    }
  })
}

module.exports = {
  pngSize,
  checkPicture,
  MAX_PICTURE_BYTES,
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
  listAvatars,
  getAvatarBase,
  getPocketAvatarFullBase,
  getPocketAvatarBase,
  storePocketAvatar,
  pruneOldPocketAvatars,
  isPocketName,
  MAX_POCKET_SKIN_BYTES,
  MAX_POCKET_SKINS,
}
