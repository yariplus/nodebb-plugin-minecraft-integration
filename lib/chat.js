const { async, db } = require('./nodebb')

const { sendPlayerChatToUsers } = require('./sockets')

const MAX_CHATS = 200

// The most recent chats of a server, oldest first.
function getChats (sid, amount, next) {
  amount = parseInt(amount, 10)
  if (!(amount > 0)) amount = 15
  if (amount > MAX_CHATS) amount = MAX_CHATS

  db.getSortedSetRevRange(`mi:server:${sid}:chat`, 0, amount - 1, (err, members) => {
    if (err) return next(err)

    const keys = members.map(member => `mi:server:${sid}:chat:${member}`).reverse()

    db.getObjects(keys, (err, chats) => {
      if (err) return next(err)

      next(null, {sid, chats: chats.filter(Boolean)})
    })
  })
}

const getChat = getChats

// Stores a chat message and sends it to the users who are online.
// Each message gets its own id. Messages used to be stored under their
// timestamp, so two in the same millisecond overwrote each other. Those older
// messages are still read: their member in the sorted set is the timestamp.
function createPlayerChat (sid, id, name, message, date, next) {
  date = parseInt(date, 10) || Date.now()

  async.waterfall([
    async.apply(db.incrObjectField, 'global', 'mi:nextChatId'),
    (chatId, next) => {
      const member = `n${chatId}`

      async.series([
        async.apply(db.setObject, `mi:server:${sid}:chat:${member}`, {id, name, message, date}),
        async.apply(db.sortedSetAdd, `mi:server:${sid}:chat`, date, member),
      ], next)
    },
  ], err => {
    if (err) return next(err)

    sendPlayerChatToUsers({sid, chat: {name, message}})

    next()
  })
}

module.exports = { getChats, getChat, createPlayerChat }
