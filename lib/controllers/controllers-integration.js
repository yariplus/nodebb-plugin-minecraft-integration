const util = require('util')

const { link: linkPlayer, unlink: unlinkPlayer } = require('../players')
const { getKey, getProfile } = require('../utils')
const { db, nconf, User } = require('../nodebb')

const helpers = require.main.require('./src/controllers/helpers')

const linkPlayerAsync = util.promisify(linkPlayer)
const getProfileAsync = util.promisify(getProfile)

const expiredPage = { expired: true, title: 'Link a Minecraft player' }

// The "/link" command sent by the Minecraft server.
function keygen (data, next) {
  const {id, name} = data
  const key = getKey()

  db.setObject(`mi:playerkey:${key}`, {id, name: name || ''}, err => {
    db.expire(`mi:playerkey:${key}`, 60 * 10) // TODO: Expire config maybe?
    next(err, {key})
  })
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
    // Sends guests to the login page, which returns them here.
    if (!req.loggedIn) return helpers.notAllowed(req, res)

    const key = req.params.key
    const player = await getKeyPlayer(key)

    if (!player) return res.render('mi/link', expiredPage)

    const user = await User.getUserFields(req.uid, ['uid', 'username', 'userslug', 'picture'])

    res.render('mi/link', {
      title: 'Link a Minecraft player',
      key: encodeURIComponent(key),
      player,
      user,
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

    // A key links one player once.
    await db.delete(`mi:playerkey:${key}`)

    await linkPlayerAsync(obj.id, req.uid)

    const userslug = await User.getUserField(req.uid, 'userslug')

    res.redirect(`${nconf.get('relative_path')}/user/${userslug}/minecraft?new=${obj.id}`)
  } catch (err) {
    next(err)
  }
}

function unlink (data, next) {
  let uid = data.socket.uid
  let id = data.id

  if (!id || !uid) return next(new Error(`Invalid parameters to unlink event: ${id}, ${uid}`))

  unlinkPlayer(id, uid, next)
}

// TODO: Create a new forum user from MC server.
function register (data) {
}

module.exports = {
  keygen,
  link,
  confirmLink,
  unlink,
  register,
}
