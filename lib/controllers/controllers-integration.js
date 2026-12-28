const util = require('util')

const { link: linkPlayer, unlink: unlinkPlayer, setPrimaryPlayer, getLinkProblem, getUidsOfPlayer } = require('../players')
const { ensureAvatars } = require('../avatars')
const Config = require('../config')
const { getKey, getProfile, isReportedName } = require('../utils')
const { db, nconf, User } = require('../nodebb')
const { rememberPendingLink, forgetPendingLink } = require('../pending-link')
const { inOrderAsync } = require('../in-order')
const { isTrustedSid } = require('../trust')

const helpers = require.main.require('./src/controllers/helpers')

const linkPlayerAsync = util.promisify(linkPlayer)
const unlinkAsync = util.promisify(unlinkPlayer)
const getProfileAsync = util.promisify(getProfile)

const expiredPage = { expired: true, title: 'Link a Minecraft player' }

const KEY_EXPIRY = 60 * 10 // TODO: Expire config maybe?

// Shown to the player who used "/link".
const NOT_TRUSTED = "This server can't link players to the forum. Use /link on another server, or ask a forum admin."

// The "/link" command sent by the Minecraft server. Only from a trusted one:
// a server can ask for a key for any player, not just those on it.
// A player has one key at a time. A new key replaces the one before it.
function keygen (data, next) {
  const {name, sid} = data
  // A Java or Floodgate player's UUID, which the middleware has trimmed.
  // Keys of the forum's database are made from it.
  const id = typeof data.id === 'string' ? data.id.toLowerCase() : ''

  if (!isPlayerId(id)) return next(new Error('No player id.'))

  const key = getKey()

  // One at a time for a player: of two at once, each would remove the same key.
  inOrderAsync(`keygen:${id}`, async () => {
    // Before the player's key of another server is removed.
    if (!await isTrustedSid(sid)) throw new Error(NOT_TRUSTED)

    await deletePlayerKey(id)

    await db.setObject(`mi:playerkey:${key}`, {id, name: isReportedName(name) ? name : '', expires: Date.now() + KEY_EXPIRY * 1000, ...(sid === undefined ? {} : {sid: String(sid)})})
    await db.expire(`mi:playerkey:${key}`, KEY_EXPIRY)

    await db.set(`mi:playerkey:of:${id}`, key)
    await db.expire(`mi:playerkey:of:${id}`, KEY_EXPIRY)

    // The forum users the player is linked to already, so that the server
    // can say so, and whether it can be linked to another one.
    const uids = await getUidsOfPlayer(id)
    const users = uids.length ? await User.getUsersFields(uids, ['username']) : []
    const linked = users.map(user => user && user.username).filter(Boolean)

    return {key, linked, linkAnother: !linked.length || Config.getAllowSharedPlayers()}
  }).then(result => next(null, result), next)
}

// Removes the key a player has not used yet, if there is one.
async function deletePlayerKey (id) {
  const key = await db.get(`mi:playerkey:of:${id}`)

  if (key) await db.delete(`mi:playerkey:${key}`)

  await db.delete(`mi:playerkey:of:${id}`)
}

// What is stored for a link key: {id, name, expires, sid}, or null if the key is
// unknown or expired. The time is checked too: the forum's cache gives the
// object after it has expired, and MongoDB removes it up to a minute later.
// A key also ends when the server that asked for it is no longer trusted, or
// was deleted. One stored by an older version has no sid.
async function getKeyObject (key) {
  // As getKey makes them. PostgreSQL refuses a null character.
  if (!/^[\w=-]{1,64}$/.test(key)) return null
  const obj = await db.getObject(`mi:playerkey:${key}`)

  if (!obj || !obj.id || Date.now() >= parseInt(obj.expires, 10)) return null
  if (obj.sid === undefined || obj.sid === null) return obj

  return await db.isSortedSetMember('mi:servers', String(obj.sid)) && await isTrustedSid(obj.sid) ? obj : null
}

// The player a link key was made for, or null if the key is unknown or expired.
async function getKeyPlayer (key) {
  const obj = await getKeyObject(key)

  if (!obj) return null

  const id = obj.id
  const player = await db.getObject(`yuuid:${id}`)
  let name = (player && player.name) || obj.name

  if (!name) {
    try {
      name = (await getProfileAsync(id)).name
    } catch (e) {}
  }

  return { id, name: name || '' }
}

// GET /m/link/:key
// Shows who is about to be linked. Nothing is linked until the form is posted.
async function link (req, res, next) {
  try {
    const key = req.params.key
    const player = await getKeyPlayer(key)

    if (!player) {
      if (req.loggedIn) forgetPendingLink(req, key)
      return res.render('mi/link', expiredPage)
    }

    ensureAvatars([player.name])

    // Guests are asked to sign in or register. The key is kept in their
    // session, and signing in or registering brings them back here.
    if (!req.loggedIn) {
      rememberPendingLink(req, key)
      req.session.returnTo = `/m/link/${encodeURIComponent(key)}`

      return res.render('mi/link', {
        title: 'Link a Minecraft player',
        guest: true,
        player,
      })
    }

    // The user has reached the page of the key they opened before signing in.
    forgetPendingLink(req, key)

    const user = await User.getUserFields(req.uid, ['uid', 'username', 'userslug', 'picture'])
    const problem = await getLinkProblem(player.id, req.uid)
    const linked = await db.sortedSetCard(`uid:${req.uid}:yuuids`)
    const already = await db.isSortedSetMember(`uid:${req.uid}:yuuids`, player.id)

    res.render('mi/link', {
      title: 'Link a Minecraft player',
      key: encodeURIComponent(key),
      player,
      user,
      // Why the link is not allowed, if it is not.
      tooManyPlayers: problem === 'too-many-players',
      playerTaken: problem === 'player-taken',
      blocked: !!problem,
      maxPlayers: Config.getMaxPlayersPerUser(),
      // What the user has now.
      alreadyLinked: already,
      hasOtherPlayers: !already && linked > 0,
      linkedCount: linked,
    })
  } catch (err) {
    next(err)
  }
}

// POST /m/link/:key
// The Confirm button. The route checks the CSRF token before this runs.
async function confirmLink (req, res, next) {
  try {
    if (!req.loggedIn) return helpers.notAllowed(req, res)

    const key = req.params.key
    const keyPath = `mi:playerkey:${key}`
    const backToPage = () => res.redirect(`${nconf.get('relative_path')}/m/link/${encodeURIComponent(key)}`)

    const obj = await getKeyObject(key)

    // The GET page shows the expired message.
    if (!obj) return backToPage()

    // Only one request at a time can use a key: the first to claim it. Two
    // accounts confirming the same key at once can't both link the player.
    if (!(await claimKey(keyPath))) return backToPage()

    // Gives the key back, for a link that is not allowed. The GET page says
    // why, and the player can be linked with it after the user has unlinked
    // another one.
    const release = () => db.deleteObjectField(keyPath, 'claimed')

    // Linked already, so there is nothing to do. Linking again would make this
    // the newest link, and the limits below take away the newest.
    if (await db.isSortedSetMember(`uid:${req.uid}:yuuids`, obj.id)) {
      await db.delete(keyPath)
      await deletePlayerKey(obj.id)
      forgetPendingLink(req, key)

      const userslug = await User.getUserField(req.uid, 'userslug')
      return res.redirect(`${nconf.get('relative_path')}/user/${userslug}/minecraft`)
    }

    if (await getLinkProblem(obj.id, req.uid)) {
      await release()
      return backToPage()
    }

    await linkPlayerAsync(obj.id, req.uid)

    // The user may have confirmed other keys at the same time, each passing
    // the limits before any was linked. The links made first stay.
    if (await overLimits(obj.id, req.uid)) {
      await unlinkAsync(obj.id, req.uid)
      await release()
      return backToPage()
    }

    // A key links one player once.
    await db.delete(keyPath)
    await deletePlayerKey(obj.id)

    forgetPendingLink(req, key)

    // A player the forum has no name for yet, such as one on an offline
    // server, keeps the name it had when it asked to link, so that its pages
    // can show it.
    if (obj.name && !(await db.getObjectField(`yuuid:${obj.id}`, 'name'))) {
      await db.setObjectField(`yuuid:${obj.id}`, 'name', obj.name)
    }

    const userslug = await User.getUserField(req.uid, 'userslug')

    res.redirect(`${nconf.get('relative_path')}/user/${userslug}/minecraft?new=${obj.id}`)
  } catch (err) {
    next(err)
  }
}

// True for the first claim of a key. The claim is a counter in the key's
// own object, so it goes with the key when it expires or is used.
async function claimKey (keyPath) {
  return parseInt(await db.incrObjectField(keyPath, 'claimed'), 10) === 1
}

// Whether a link just made breaks the limits in the settings, counting only
// the links made before it: more players than the user may have, or a
// player linked to another user when players may not be shared. Ties in
// time go by id, the same in every process.
async function overLimits (yuuid, uid) {
  const max = Config.getMaxPlayersPerUser()

  if (max && !(await db.getSortedSetRange(`uid:${uid}:yuuids`, 0, max - 1)).includes(String(yuuid))) return true

  if (!Config.getAllowSharedPlayers()) {
    const [first] = await db.getSortedSetRange(`yuuid:${yuuid}:uids`, 0, 0)

    if (first !== undefined && String(first) !== String(uid)) return true
  }

  return false
}

function unlink (data, next) {
  let uid = data.socket.uid
  let id = data.id

  if (!isPlayerId(id) || !uid) return next(new Error('[[error:invalid-data]]'))

  unlinkPlayer(id, uid, err => next(err))
}

const isPlayerId = id => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id)

// Socket: makes one of the caller's linked players their primary player.
function setPrimary (data, next) {
  const uid = data.socket.uid
  const id = data.id

  if (!isPlayerId(id) || !uid) return next(new Error('[[error:invalid-data]]'))

  setPrimaryPlayer(id, uid).then(() => next(), next)
}

module.exports = {
  keygen,
  link,
  confirmLink,
  unlink,
  setPrimary,
}
