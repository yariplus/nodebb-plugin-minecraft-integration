const util = require('util')

const { link: linkPlayer, unlink: unlinkPlayer, setPrimaryPlayer, getLinkProblem } = require('../players')
const { ensureAvatars } = require('../avatars')
const Config = require('../config')
const { getKey, getProfile } = require('../utils')
const { db, nconf, User } = require('../nodebb')
const { rememberPendingLink, forgetPendingLink } = require('../pending-link')

const helpers = require.main.require('./src/controllers/helpers')

const linkPlayerAsync = util.promisify(linkPlayer)
const getProfileAsync = util.promisify(getProfile)

const expiredPage = { expired: true, title: 'Link a Minecraft player' }

const KEY_EXPIRY = 60 * 10 // TODO: Expire config maybe?

// The "/link" command sent by the Minecraft server.
// A player has one key at a time. A new key replaces the one before it.
function keygen (data, next) {
  const {id, name} = data

  if (!id) return next(new Error('No player id.'))

  const key = getKey()

  ;(async () => {
    await deletePlayerKey(id)

    await db.setObject(`mi:playerkey:${key}`, {id, name: name || ''})
    await db.expire(`mi:playerkey:${key}`, KEY_EXPIRY)

    await db.set(`mi:playerkey:of:${id}`, key)
    await db.expire(`mi:playerkey:of:${id}`, KEY_EXPIRY)

    // The forum users the player is linked to already, so that the server
    // can say so, and whether it can be linked to another one.
    const uids = await db.getSortedSetRange(`yuuid:${id}:uids`, 0, -1)
    const users = uids.length ? await User.getUsersFields(uids, ['username']) : []
    const linked = users.map(user => user && user.username).filter(Boolean)

    return {key, linked, linkAnother: !linked.length || Config.getAllowSharedPlayers()}
  })().then(result => next(null, result), next)
}

// Removes the key a player has not used yet, if there is one.
async function deletePlayerKey (id) {
  const key = await db.get(`mi:playerkey:of:${id}`)

  if (key) await db.delete(`mi:playerkey:${key}`)

  await db.delete(`mi:playerkey:of:${id}`)
}

// The player a link key was made for, or null if the key is unknown or expired.
async function getKeyPlayer (key) {
  const obj = await db.getObject(`mi:playerkey:${key}`)

  if (!obj || !obj.id) return null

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
    const obj = await db.getObject(`mi:playerkey:${key}`)

    // The GET page shows the expired message.
    if (!obj || !obj.id) return res.redirect(`${nconf.get('relative_path')}/m/link/${encodeURIComponent(key)}`)

    // The GET page says why. The key is kept, so that the player can be
    // linked with it after the user has unlinked another one.
    if (await getLinkProblem(obj.id, req.uid)) return res.redirect(`${nconf.get('relative_path')}/m/link/${encodeURIComponent(key)}`)

    // A key links one player once.
    await db.delete(`mi:playerkey:${key}`)
    await deletePlayerKey(obj.id)

    await linkPlayerAsync(obj.id, req.uid)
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

// TODO: Create a new forum user from MC server.
function register (data) {
}

module.exports = {
  keygen,
  link,
  confirmLink,
  unlink,
  setPrimary,
  register,
}
