// Users controllers

const { async, db, User } = require('../nodebb')

const Config = require('../config')
const Updater = require('../updater')
const { parseFormatCodes, formatPlaytime } = require('../utils')

const { getPlayersByUid } = require('../players')
const { withTrustedLooks } = require('../trust')
const { ensureAvatars } = require('../avatars')

const privileges = require.main.require('./src/privileges')

const { getLinkedUsers, getUserFromName, getUserFromUuid, getUsersFromUuids } = require('../users')
const { trimUUID, isReportedId, isReportedName } = require('../utils')

// These routes show who is linked to whom, so they follow the forum's own
// privilege for viewing the user list.
function canViewUsers (req, res, next) {
  privileges.global.can('view:users', req.uid).then(can => {
    if (!can) return res.status(403).json({ error: 'You are not allowed to view users.' })

    next()
  }, () => res.status(500).json({ error: 'Something went wrong.' }))
}

// GET users?page=1
// Forum users with a linked player, 50 to a page.
function users (req, res) {
  canViewUsers(req, res, () => {
    const page = parseInt(req.query.page, 10) > 0 ? parseInt(req.query.page, 10) : 1

    getLinkedUsers({ start: (page - 1) * 50, count: 50 }, (err, users) => {
      if (err) return res.status(500).json({ error: err.message })

      res.render('mi/data', { data: users, page })
    })
  })
}

// GET users/name/:name and users/uuid/:id
// The forum user of a player, 404 if the player is not linked.
function user (req, res) {
  canViewUsers(req, res, () => {
    const { id, name } = req.params

    if (id && !/^[0-9a-fA-F]{32}$/.test(trimUUID(id))) return res.status(404).json({ error: 'No linked user found for this player.' })
    if (!id && !isReportedName(name)) return res.status(404).json({ error: 'No linked user found for this player.' })

    const done = (err, user) => {
      if (err || !user) return res.status(404).json({ error: 'No linked user found for this player.' })

      res.render('mi/data', { data: user })
    }

    if (id) return getUserFromUuid(trimUUID(id).toLowerCase(), done)

    getUserFromName(name, done)
  })
}

// The most players a page can ask about at once. A page with more asks again.
const MAX_LOOKUP = 500

// Socket: the forum users of the players a widget shows, so that their
// avatars link to them. {ids} gives {[id]: {username, userslug}}. Nobody is
// listed to a visitor who may not view users.
function playerUsers (data, next) {
  const ids = Array.isArray(data.ids) ? [...new Set(data.ids.slice(0, MAX_LOOKUP))].filter(id => typeof id === 'string' && isReportedId(id.replace(/^pocket:/, ''))) : []
  if (!ids.length) return next(null, {})

  privileges.global.can('view:users', data.socket.uid).then(can => {
    if (!can) return next(null, {})
    getUsersFromUuids(ids, next)
  }, next)
}

// GET /user/:userslug/minecraft
// The route has checked that the user exists and may be viewed, and put
// the profile's data in res.locals.userData. The players linked to the
// account are shown with what the forum knows of each.
function profile (req, res, next) {
  const payload = res.locals.userData

  if (!payload) return next()

  async.waterfall([
    next => getPlayersByUid(payload.uid, (err, players) => {
      if (err || !players || !players.length) return next(null, [])

      const ids = players.map(player => player.id)

      async.parallel({
        stored: next => db.getObjectsFields(ids.map(id => `yuuid:${id}`), ['prefix', 'playtime', 'joinedSid']).then(withTrustedLooks).then(stored => next(null, stored), next),
        seen: async.apply(db.sortedSetScores, 'mi:players:seen', ids),
        settings: next => User.getSettings(req.uid).then(settings => next(null, settings), () => next(null, {})),
      }, (err, results) => {
        if (err) return next(err)

        const lang = req.query.lang || results.settings.userLang

        next(null, players.map((player, i) => {
          const stored = results.stored[i] || {}
          const playtime = parseInt(stored.playtime, 10)
          const seen = parseInt(results.seen[i], 10)

          return {
            ...player,
            // HTML with the text escaped. The template outputs it unescaped.
            prefix: stored.prefix ? parseFormatCodes(stored.prefix) : '',
            playtime: playtime > 0 ? formatPlaytime(playtime, lang) : '',
            lastonline: seen > 0 ? new Date(seen).toISOString() : '',
          }
        }))
      })
    }),
  ], (err, players) => {
    if (err) return next(err)

    payload.hasPlayers = players.length > 0
    payload.hasManyPlayers = players.length > 1
    payload.players = players
    // Columns no player has anything in are left out.
    payload.showPrefix = players.some(player => player.prefix)
    payload.showPlaytime = players.some(player => player.playtime)
    payload.showLastOnline = players.some(player => player.lastonline)

    ensureAvatars(players.map(player => player.name))

    payload.title = `[[mi:account_title, ${payload.username}]]`

    res.render('account/minecraft', payload)
  })
}

// export function deleteUser (data, next) {
  // if (!data || !data.uid) return next(new Error('No uid'))

  // const uid = parseInt(data.uid, 10)

  // Backend.sortedSetRemove()
  // Backend.getUuidsFromUid( uid, function (yuuids, next) {
  // async.each(yuuids, function (yuuid, next) {
  // Backend.getUidsFromUuid(yuuid, function (err, uids) {
  // Backend.getPrimaryUid(yuuid, function (err, primaryuid) {
  // if (!err && primaryuid && parseInt(primaryuid, 10) === uid) {
  // db.getSortedSetRange('yuuid:' + yuuid  + ':uids', 0, -1, function (err, uids) {
  // })
  // }
  // })
  // })
  // })
  // })

  // async.parallel([
  // Get all uuids, get primary uids, reset primary uid to something else if equal, remove from set.

// // async.apply(db.deleteObjectField, 'yuuid:' + id,  'uid'),
// async.apply(db.sortedSetRemove,   'yuuids:linked', id),
// function (next) {
// db.getSortedSetRange('yuuid:' + id  + ':uids', 0, -1, function (err, uids) {
// async.each(uids, function (uid, next) {
// async.parallel([
// async.apply(db.sortedSetRemove, 'yuuid:' + id  + ':uids',   uid),
// async.apply(db.sortedSetRemove, 'uid:'   + uid + ':yuuids', id)
// ], next)
// }, next)
// })
// }
// ], next)
// }

module.exports = {
  users,
  user,
  playerUsers,
  profile,
}
