const { async, db, User } = require('./nodebb')

const { sendPlayerChatToUsers } = require('./sockets')
const { parseChatCodes, escapeHTML } = require('./utils')

const MAX_CHATS = 200

// What a chat message can be:
//   player     said in game by a player, with the player's id and name
//   web        sent from the forum's chat widget, by a forum user
//   broadcast  from the server itself, a plugin or a map, such as /say,
//              an announcement or Dynmap web chat. Its name, if any, says
//              where it came from.
const TYPES = ['player', 'web', 'broadcast']

// The most recent chats of a server, oldest first, formatted for display.
// options.broadcasts: false leaves out broadcasts, and gives as many of the
// other messages instead.
function getChats (sid, amount, options, next) {
  if (typeof options === 'function') [options, next] = [{}, options]

  amount = parseInt(amount, 10)
  if (!(amount > 0)) amount = 15
  if (amount > MAX_CHATS) amount = MAX_CHATS

  const all = options.broadcasts !== false

  db.getSortedSetRevRange(`mi:server:${sid}:chat`, 0, (all ? amount : MAX_CHATS) - 1, (err, members) => {
    if (err) return next(err)

    members.reverse()

    db.getObjects(members.map(member => `mi:server:${sid}:chat:${member}`), (err, chats) => {
      if (err) return next(err)

      chats.forEach((chat, i) => { if (chat) chat.cid = members[i] })
      chats = chats.filter(chat => chat && (all || chat.type !== 'broadcast')).slice(-amount)

      formatChats(chats, (err, chats) => {
        if (err) return next(err)
        next(null, {sid, chats})
      })
    })
  })
}

const getChat = getChats

// Adds what the widget shows to stored chats, which have their id in `cid`:
//   html       the message as HTML. Minecraft format codes are turned into
//              colours for player and broadcast messages, and everything is
//              escaped. Web chat has its codes removed when it is sent.
//   time       the date as an ISO string, for timeago.
//   user       for web chat, the forum user who sent it.
//   isPlayer, isWeb, isBroadcast
//   pocket     true for a player of a pocket server, whose face is drawn from
//              the skin it sent.
// The raw message and name are kept, for the API.
function formatChats (chats, next) {
  chats.forEach(chat => {
    // Chats stored before types existed are from players, or from the web
    // with the id "uuid".
    if (!TYPES.includes(chat.type)) chat.type = chat.id === 'uuid' ? 'web' : 'player'

    chat.date = parseInt(chat.date, 10) || 0
    // A date out of range, stored before dates were checked, has no time.
    const time = new Date(chat.date)
    chat.time = isNaN(time) ? '' : time.toISOString()
    if (chat.pocket) chat.pocket = true
    chat.isPlayer = chat.type === 'player'
    chat.isWeb = chat.type === 'web'
    chat.isBroadcast = chat.type === 'broadcast'
    chat.html = chat.isWeb ? escapeHTML(chat.message || '') : parseChatCodes(chat.message || '')
  })

  const uids = [...new Set(chats.filter(chat => chat.isWeb && parseInt(chat.uid, 10) > 0).map(chat => parseInt(chat.uid, 10)))]

  if (!uids.length) return next(null, chats)

  User.getUsersFields(uids, ['uid', 'username', 'userslug', 'picture'], (err, users) => {
    if (err) return next(err)

    const byUid = {}
    users.forEach(user => { if (user && user.uid) byUid[user.uid] = user })

    chats.forEach(chat => {
      if (chat.isWeb && byUid[chat.uid]) chat.user = byUid[chat.uid]
    })

    next(null, chats)
  })
}

// A day: how far a chat's date may be from the forum's clock. The date a
// server sends is its own clock's, which can be a little off.
const MAX_DATE_DRIFT = 24 * 60 * 60 * 1000

// The date sent with a chat, if it is a time in milliseconds near now,
// otherwise now.
function chatDate (date) {
  const now = Date.now()
  date = Number(date)
  return Number.isFinite(date) && Math.abs(date - now) <= MAX_DATE_DRIFT ? Math.floor(date) : now
}

// Stores a chat message and sends it, formatted, to the users who are online.
// Each message gets its own id. Messages used to be stored under their
// timestamp, so two in the same millisecond overwrote each other. Those older
// messages are still read: their member in the sorted set is the timestamp.
function createChat (sid, chat, next) {
  const stored = {
    type: TYPES.includes(chat.type) ? chat.type : 'player',
    id: chat.id || '',
    name: chat.name || '',
    message: chat.message,
    date: chatDate(chat.date),
  }

  if (chat.uid) stored.uid = chat.uid
  if (chat.pocket) stored.pocket = 1

  async.waterfall([
    async.apply(db.incrObjectField, 'global', 'mi:nextChatId'),
    (chatId, next) => {
      const member = `n${chatId}`

      async.series([
        async.apply(db.setObject, `mi:server:${sid}:chat:${member}`, stored),
        async.apply(db.sortedSetAdd, `mi:server:${sid}:chat`, stored.date, member),
        async.apply(pruneChats, sid),
      ], err => next(err, member))
    },
    (cid, next) => formatChats([{...stored, cid}], next),
  ], (err, chats) => {
    if (err) return next(err)

    sendPlayerChatToUsers({sid, chat: chats[0]})

    next()
  })
}

// Only the newest MAX_CHATS messages are ever read. Older ones are removed
// as new ones come, at most PRUNE_BATCH at a time: versions up to
// 0.9.0-alpha.1 kept them all, and the database can't take a hundred
// thousand or so in one call.
const PRUNE_BATCH = 5000

function pruneChats (sid, next) {
  const key = `mi:server:${sid}:chat`

  db.getSortedSetRevRange(key, MAX_CHATS, MAX_CHATS + PRUNE_BATCH - 1, (err, members) => {
    if (err || !members || !members.length) return next(err)

    async.series([
      async.apply(db.deleteAll, members.map(member => `${key}:${member}`)),
      async.apply(db.sortedSetRemove, key, members),
    ], err => next(err))
  })
}

// Removes the web chat of a deleted user, of the messages that are shown.
async function forgetUser (uid) {
  for (const sid of await db.getSortedSetRange('mi:servers', 0, -1)) {
    const key = `mi:server:${sid}:chat`
    const members = await db.getSortedSetRevRange(key, 0, MAX_CHATS - 1)
    const uids = await db.getObjectsFields(members.map(member => `${key}:${member}`), ['uid'])
    const theirs = members.filter((member, i) => uids[i] && String(uids[i].uid) === String(uid))
    if (!theirs.length) continue

    await db.sortedSetRemove(key, theirs)
    await db.deleteAll(theirs.map(member => `${key}:${member}`))
  }
}

function createPlayerChat (sid, id, name, message, date, next) {
  createChat(sid, {type: 'player', id, name, message, date}, next)
}

module.exports = { getChats, getChat, createChat, createPlayerChat, forgetUser, formatChats, chatDate, pruneChats, MAX_CHATS, TYPES }
