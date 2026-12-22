// Clicks on the vote list widget's Vote buttons, counted per server, vote
// site and day. A logged-in user's first click on a site each day is also
// counted as a unique click, and marks that site as voted on for them that day.
//
//   mi:server:{sid}:votes:{day}        hash, {service}: clicks and
//                                      {service}:unique: users who clicked
//   mi:server:{sid}:votes:{day}:users  set of "{uid}:{service}"
//   mi:server:{sid}:votes              sorted set of the days, by timestamp
//
// The day is the UTC date, as YYYY-MM-DD. The counts are kept for a little
// over a year. Who clicked is only needed that day, and kept for two.

const { async, db } = require('./nodebb')
const { inOrder } = require('./in-order')
const { voteServices } = require('./utils')

const KEEP_SECONDS = 400 * 24 * 60 * 60
const KEEP_USERS_SECONDS = 2 * 24 * 60 * 60
const MAX_DAYS = 366

const isService = service => voteServices.some(entry => entry.service === service)
const dayOf = time => new Date(time).toISOString().slice(0, 10)

function recordClick (data, next) {
  const sid = parseInt(data && data.sid, 10)
  const service = data && data.service
  const uid = data && data.socket ? parseInt(data.socket.uid, 10) || 0 : 0

  if (!(sid >= 0) || !isService(service)) return next(new Error('[[error:invalid-data]]'))

  // Only for a server that exists, so that made-up ids don't leave a list
  // of days behind that never expires.
  db.isSortedSetMember('mi:servers', String(sid), (err, exists) => {
    if (err) return next(err)
    if (!exists) return next(new Error('[[error:invalid-data]]'))

    if (!uid) return countClick(sid, service, uid, next)

    // One at a time: two clicks at once would both be the user's first.
    inOrder(`votes:${sid}:${uid}`, next => countClick(sid, service, uid, next), next)
  })
}

function countClick (sid, service, uid, next) {
  const now = Date.now()
  const day = dayOf(now)
  const key = `mi:server:${sid}:votes:${day}`

  async.waterfall([
    next => db.incrObjectField(key, service, err => next(err)),
    next => db.sortedSetAdd(`mi:server:${sid}:votes`, Date.parse(day), day, next),
    next => db.expire(key, KEEP_SECONDS, next),
    next => {
      if (!uid) return next()

      db.isSetMember(`${key}:users`, `${uid}:${service}`, (err, clicked) => {
        if (err || clicked) return next(err)

        async.series([
          async.apply(db.setAdd, `${key}:users`, `${uid}:${service}`),
          async.apply(db.expire, `${key}:users`, KEEP_USERS_SECONDS),
          async.apply(db.incrObjectField, key, `${service}:unique`),
        ], err => next(err))
      })
    },
  ], err => next(err, { day, service }))
}

// The sites the user clicked Vote on today, for the widget.
function getVotedToday (sid, uid, next) {
  uid = parseInt(uid, 10)
  if (!(uid > 0)) return next(null, [])

  const key = `mi:server:${sid}:votes:${dayOf(Date.now())}:users`

  db.isSetMembers(key, voteServices.map(entry => `${uid}:${entry.service}`), (err, clicked) => {
    if (err) return next(err)
    next(null, voteServices.filter((entry, i) => clicked[i]).map(entry => entry.service))
  })
}

// The clicks of the last `days` days, newest first:
// [{day, services: {[service]: {clicks, unique}}}]
function getClicks (data, next) {
  const sid = parseInt(data && data.sid, 10)
  let days = parseInt(data && data.days, 10)

  if (!(sid >= 0)) return next(new Error('[[error:invalid-data]]'))
  if (!(days > 0)) days = 30
  if (days > MAX_DAYS) days = MAX_DAYS

  db.getSortedSetRevRange(`mi:server:${sid}:votes`, 0, days - 1, (err, list) => {
    if (err) return next(err)

    db.getObjects(list.map(day => `mi:server:${sid}:votes:${day}`), (err, counts) => {
      if (err) return next(err)

      next(null, list.map((day, i) => {
        const services = {}
        const count = counts[i] || {}

        voteServices.forEach(({ service }) => {
          if (count[service] === undefined) return
          services[service] = {
            clicks: parseInt(count[service], 10) || 0,
            unique: parseInt(count[`${service}:unique`], 10) || 0,
          }
        })

        return { day, services }
      }))
    })
  })
}

// For a deleted user. The counts stay.
async function forgetUser (uid) {
  for (const sid of await db.getSortedSetRange('mi:servers', 0, -1)) {
    const days = await db.getSortedSetRange(`mi:server:${sid}:votes`, 0, -1)
    const keys = days.map(day => `mi:server:${sid}:votes:${day}:users`)
    if (keys.length) await db.setRemove(keys, voteServices.map(({ service }) => `${uid}:${service}`))
  }
}

module.exports = { recordClick, getVotedToday, getClicks, forgetUser }
