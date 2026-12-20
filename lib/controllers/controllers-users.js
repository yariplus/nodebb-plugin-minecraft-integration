// Users controllers

const { accountHelpers, async, db, nconf, User } = require('../nodebb')

const Config = require('../config')
const Updater = require('../updater')
const { parseFormatCodes } = require('../utils')

const { getPlayersByUid } = require('../players')
const { ensureAvatars } = require('../avatars')

const moment = require('moment')

const privileges = require.main.require('./src/privileges')

const { getLinkedUsers, getUserFromName, getUserFromUuid } = require('../users')
const { trimUUID } = require('../utils')

// These routes show who is linked to whom, so they follow the forum's own
// privilege for viewing the user list.
function canViewUsers (req, res, next) {
  privileges.global.can('view:users', req.uid).then(can => {
    if (!can) return res.status(403).json({ error: '[[error:no-privileges]]' })

    next()
  }, () => res.status(500).json({ error: '[[error:unknown]]' }))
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

    if (id && !/^[0-9a-fA-F]{32}$/.test(trimUUID(id))) return res.status(404).json({ error: '[[error:not-found]]' })
    if (!id && !/^[.*]?[A-Za-z0-9_]{1,16}$/.test(name || '')) return res.status(404).json({ error: '[[error:not-found]]' })

    const done = (err, user) => {
      if (err || !user) return res.status(404).json({ error: '[[error:not-found]]' })

      res.render('mi/data', { data: user })
    }

    if (id) return getUserFromUuid(trimUUID(id).toLowerCase(), done)

    getUserFromName(name, done)
  })
}

function profile (req, res, next) {
  let payload = {}

  async.waterfall([
    async.apply(accountHelpers.getUserDataByUserSlug, req.params.userslug, req.uid),
    (userData, next) => {
      if (!userData) return res.redirect(`${nconf.get('relative_path')}/`)

      payload = userData

      getPlayersByUid(userData.uid, (err, players) => {
        if (err || !players || !players.length) {
          payload.hasPlayers = false
        } else {
          players = players.map(player => {
            player.prefix = parseFormatCodes(player.prefix)
            player.lastonline = moment(player.lastonline).format('M/D/YY h:mm a')
            return player
          })

          payload.hasPlayers = true
          payload.hasManyPlayers = players.length > 1
          payload.players = players
        }

        ensureAvatars((payload.players || []).map(player => player.name))
        next()
      })
    }
  ], err => {
    if (err) return next(err)

    payload.title = req.params.userslug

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
  profile,
}
