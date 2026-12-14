// Forum notifications for players in game.
//
// When a user gets a notification, each Minecraft server where one of the
// user's linked players is online is sent an `eventNotification`:
//
//   {id, name, message, url, unread}
//
// id and name are the player's, message is the notification as plain text,
// url is the full address of what it is about, and unread is how many
// notifications the user has not read. When a linked player joins a server
// and the user has unread notifications, the server is sent one with how
// many there are, and the address of the notifications page.
//
// The Minecraft server shows these to the player. A server whose plugin does
// not know the event ignores it.

const { async, db, nconf, translator, User, Meta } = require('./nodebb')

const Config = require('./config')
const Logger = require('./logger')
const { getMinecraftSocket } = require('./sockets')
const { getServersSids } = require('./servers')

const enabled = () => parseInt(Config.settings.get('gameNotifications'), 10) !== 0

const MAX_MESSAGE_LENGTH = 256

// Plain text, for the game: no tags, the common entities decoded, no
// format codes, on one line.
function toPlainText (html) {
  return String(html || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/§.?/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MESSAGE_LENGTH)
}

const absolute = path => {
  const base = nconf.get('url') || ''
  if (!path) return base
  if (/^https?:\/\//i.test(path)) return path
  return base + (path.startsWith('/') ? path : `/${path}`)
}

// The servers each of these players is on: {[id]: [{sid, name}]}.
function findOnline (ids, next) {
  getServersSids((err, sids) => {
    if (err) return next(err)

    async.map(sids, (sid, next) => db.getSortedSetRange(`mi:server:${sid}:players`, 0, -1, next), (err, lists) => {
      if (err) return next(err)

      const online = {}

      lists.forEach((members, i) => {
        (members || []).forEach(member => {
          const split = member.lastIndexOf(':')
          const name = member.slice(0, split)
          const id = member.slice(split + 1)

          if (ids.includes(id)) (online[id] = online[id] || []).push({ sid: sids[i], name })
        })
      })

      next(null, online)
    })
  })
}

function send (sid, payload) {
  getMinecraftSocket({ sid }, (err, socket) => {
    // Not connected: nothing to send to.
    if (err) return Logger.debug(`No notification sent to server ${sid}:`, err.message)
    socket.emit('eventNotification', payload)
  })
}

// action:notification.pushed
function onNotificationPushed ({ notification, uids }) {
  if (!enabled() || !notification || !Array.isArray(uids) || !uids.length) return

  const language = Meta.config.defaultLang || 'en-GB'

  translator.translate(String(notification.bodyShort || ''), language, text => {
    const message = toPlainText(text)
    if (!message) return

    uids.forEach(uid => {
      async.parallel({
        ids: next => db.getSortedSetRevRange(`uid:${uid}:yuuids`, 0, -1, next),
        unread: next => User.notifications.getUnreadCount(uid).then(count => next(null, count), next),
      }, (err, { ids, unread } = {}) => {
        if (err) return Logger.error('Could not send a notification to the game:', err)
        if (!ids || !ids.length) return

        findOnline(ids, (err, online) => {
          if (err) return Logger.error('Could not send a notification to the game:', err)

          Object.keys(online).forEach(id => {
            online[id].forEach(({ sid, name }) => send(sid, { id, name, message, url: absolute(notification.path), unread }))
          })
        })
      })
    })
  })
}

// After a player has joined a server: tell them about unread notifications.
function onPlayerJoin (sid, id, name) {
  if (!enabled()) return

  db.getSortedSetRevRange(`yuuid:${id}:uids`, 0, -1, (err, uids) => {
    if (err || !uids || !uids.length) return

    async.map(uids, (uid, next) => User.notifications.getUnreadCount(uid).then(count => next(null, count), next), (err, counts) => {
      if (err) return Logger.error('Could not count unread notifications:', err)

      const unread = counts.reduce((sum, count) => sum + (parseInt(count, 10) || 0), 0)
      if (!unread) return

      translator.translate(`[[mi:game_notifications_unread, ${unread}]]`, Meta.config.defaultLang || 'en-GB', message => {
        send(sid, { id, name, message: toPlainText(message), url: absolute('/notifications'), unread })
      })
    })
  })
}

module.exports = { onNotificationPushed, onPlayerJoin, toPlainText }
