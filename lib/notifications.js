// Forum notifications for players in game.
//
// When a user gets a notification, each of the user's linked players who is
// online is sent an `eventNotification`, once, on one server (the one that
// pinged most recently, if more than one lists the player):
//
//   {id, name, message, url, unread}
//
// id and name are the player's, message is the notification as plain text,
// url is the full address of what it is about, and unread is how many
// notifications the user has not read. When a linked player joins a server
// and the user has unread notifications, the server is sent one with how
// many there are, and the address of the notifications page; once for
// joins within a few seconds of each other, as on a proxy and its backend.
//
// Only trusted servers are sent these, or count for who is online: see
// lib/trust.js.
//
// The Minecraft server shows these to the player. A server whose plugin does
// not know the event ignores it.

const { db, nconf, translator, User, Meta } = require('./nodebb')

const Config = require('./config')
const Logger = require('./logger')
const { decodeEntities, clip } = require('./utils')
const { getMinecraftSocket } = require('./sockets')
const { getTrustedSids, isTrustedSid } = require('./trust')

const enabled = () => parseInt(Config.settings.get('gameNotifications'), 10) !== 0

const MAX_MESSAGE_LENGTH = 256

// Plain text, for the game: no tags, the common entities decoded, no
// format codes, on one line.
function toPlainText (html) {
  const text = decodeEntities(String(html || '').replace(/<[^>]*>/g, ''))
    .replace(/§.?/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  return clip(text, MAX_MESSAGE_LENGTH)
}

const absolute = path => {
  const base = nconf.get('url') || ''
  if (!path) return base
  if (/^https?:\/\//i.test(path)) return path
  return base + (path.startsWith('/') ? path : `/${path}`)
}

// The linked players online now, each on one server: {[id]: {sid, name}}.
// A player listed by more than one server, such as a proxy and the backend
// behind it when each has its own server entry, is put on the server that
// pinged most recently, so that they are told everything once. A server that
// isn't trusted is left out before that, or it could keep a player's
// notifications from the server they are on.
async function getOnlinePlayers () {
  const sids = await getTrustedSids((await db.getSortedSetRange('mi:servers', 0, -1)) || [])
  if (!sids.length) return {}

  const [lists, statuses] = await Promise.all([
    Promise.all(sids.map(sid => db.getSortedSetRange(`mi:server:${sid}:players`, 0, -1))),
    db.getObjectsFields(sids.map(sid => `mi:server:${sid}`), ['lastPing']),
  ])

  const online = {}

  lists.forEach((members, i) => {
    const lastPing = parseInt(statuses[i] && statuses[i].lastPing, 10) || 0

    ;(members || []).forEach(member => {
      // "name:id", or "name:pocket:id" from a pocket server's status.
      const name = member.slice(0, member.indexOf(':'))
      const id = member.slice(member.lastIndexOf(':') + 1)

      if (!online[id] || online[id].lastPing < lastPing) online[id] = { sid: sids[i], name, lastPing }
    })
  })

  return online
}

function send (sid, payload) {
  getMinecraftSocket({ sid }, (err, socket) => {
    // Not connected: nothing to send to.
    if (err) return Logger.debug(`No notification sent to server ${sid}:`, err.message)
    socket.emit('eventNotification', payload)
  })
}

// The users of the online players, among these uids: {[uid]: [id]}.
async function getOnlineUsers (uids, online) {
  const ids = Object.keys(online)
  if (!ids.length) return {}

  const wanted = new Set(uids.map(String))
  const users = {}

  const lists = await Promise.all(ids.map(id => db.getSortedSetRange(`yuuid:${id}:uids`, 0, -1)))
  lists.forEach((linked, i) => {
    (linked || []).map(String).filter(uid => wanted.has(uid)).forEach(uid => {
      (users[uid] = users[uid] || []).push(ids[i])
    })
  })

  return users
}

async function sendNotification (notification, uids) {
  // Who is online is read once, from the few players online rather than
  // from every user notified, and only their unread notifications counted.
  const online = await getOnlinePlayers()
  const users = await getOnlineUsers(uids, online)
  const notified = Object.keys(users)
  if (!notified.length) return

  const text = await translator.translate(String(notification.bodyShort || ''), Meta.config.defaultLang || 'en-GB')
  const message = toPlainText(text)
  if (!message) return

  // A player linked to more than one notified user is told once.
  const told = new Set()

  for (const uid of notified) {
    const unread = await User.notifications.getUnreadCount(uid)

    users[uid].filter(id => !told.has(id)).forEach(id => {
      told.add(id)
      const { sid, name } = online[id]
      send(sid, { id, name, message, url: absolute(notification.path), unread })
    })
  }
}

// action:notification.pushed
function onNotificationPushed ({ notification, uids }) {
  if (!enabled() || !notification || !Array.isArray(uids) || !uids.length) return

  sendNotification(notification, uids).catch(err => Logger.error('Could not send a notification to the game:', err))
}

// A player joining a proxy network joins the proxy and a backend, which may
// be separate servers here. The unread count is sent for the first of
// these joins only.
const JOIN_NOTICE_SECONDS = 15

// After a player has joined a server: tell them about unread notifications.
async function tellUnread (sid, id, name) {
  // Before the join is counted: one at a trusted server may follow.
  if (!(await isTrustedSid(sid))) return

  const key = `mi:yuuid:${id}:join-notice`
  const joins = parseInt(await db.incrObjectField(key, 'joins'), 10)

  // Checked, not only expired: MongoDB removes what has expired once a minute.
  const last = joins > 1 ? parseInt(await db.getObjectField(key, 'at'), 10) : 0
  // The first of joins that came together hasn't stored its time yet.
  if (joins > 1 && !(Date.now() - last >= JOIN_NOTICE_SECONDS * 1000)) {
    if (!last) await db.expire(key, JOIN_NOTICE_SECONDS)
    return
  }

  await db.setObjectField(key, 'at', Date.now())
  await db.expire(key, JOIN_NOTICE_SECONDS)

  const uids = await db.getSortedSetRevRange(`yuuid:${id}:uids`, 0, -1)
  if (!uids || !uids.length) return

  const counts = await Promise.all(uids.map(uid => User.notifications.getUnreadCount(uid)))
  const unread = counts.reduce((sum, count) => sum + (parseInt(count, 10) || 0), 0)
  if (!unread) return

  const text = unread === 1 ? '[[mi:game_notifications_unread_one]]' : `[[mi:game_notifications_unread, ${unread}]]`
  const message = await translator.translate(text, Meta.config.defaultLang || 'en-GB')
  send(sid, { id, name, message: toPlainText(message), url: absolute('/notifications'), unread })
}

function onPlayerJoin (sid, id, name) {
  if (!enabled()) return

  tellUnread(sid, id, name).catch(err => Logger.error('Could not count unread notifications:', err))
}

module.exports = { onNotificationPushed, onPlayerJoin, toPlainText }
