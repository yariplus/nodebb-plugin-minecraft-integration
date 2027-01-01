const { async, db, User } = require('../nodebb')

const { sendWebChatToServer } = require('../sockets')
const { createChat, getChats } = require('../chat')
const { trimUUID, isReportedId, isReportedName, stripFormatCodes, clip } = require('../utils')
const { getServerConfig, isServerDisabled } = require('../servers')
const { render: renderChatWidget } = require('../widgets/chat')
const Config = require('../config')
const { canWebChat } = require('../privileges')

// The most recent chats, as data.
function chat (req, res) {
  const { sid, chats } = req.params

  getChats(sid, chats, (err, chats) => {
    res.render('mi/data', {data: err ? {sid, chats: []} : chats})
  })
}

const CHAT_PAGE_MESSAGES = 50
const CHAT_PAGE_HEIGHT = 500

// The chat page: the chat widget, larger, on a page of its own.
function chatPage (req, res, next) {
  const sid = parseInt(req.params.sid, 10)
  if (isNaN(sid) || sid < 0) return next()

  getServerConfig(sid, (err, config) => {
    // No such server.
    if (err || !config) return next()

    renderChatWidget({sid, uid: req.uid, amount: CHAT_PAGE_MESSAGES, height: CHAT_PAGE_HEIGHT}, (err, data) => {
      if (err) return next(err)

      // A server turned off in the ACP takes nothing from the forum.
      if (isServerDisabled(config)) data.user.canChat = false

      res.render('mi/chat', {...data, title: config.name ? `${stripFormatCodes(config.name)} Chat` : 'Minecraft Chat'})
    })
  })
}

const MAX_WEB_CHAT_LENGTH = 256

// When each user last sent web chat, by uid. Kept in memory: the check and
// the update happen in one step, so a burst of messages cannot slip past it.
// A forum that runs several NodeBB processes keeps one of these per process.
const lastWebChat = new Map()

// True if the user sent web chat less than the configured delay ago.
function mustWait (uid) {
  const delay = Config.getWebChatDelay() * 1000
  if (!delay) return false

  const now = Date.now()

  if (now - lastWebChat.get(uid) < delay) return true

  lastWebChat.set(uid, now)

  // Clean up users whose cooldown has expired.
  if (lastWebChat.size > 1000) {
    lastWebChat.forEach((time, uid) => {
      if (now - time >= delay) lastWebChat.delete(uid)
    })
  }

  return false
}

// Whether a user may send web chat: has a linked player and the web chat
// privilege (Manage > Privileges), as the chat widget's box needs, and is not
// banned or muted on the forum. Web chat is broadcast on the Minecraft server,
// so the forum's own sanctions apply to it as they do to posts.
async function checkCanChat (uid) {
  if (!(await canWebChat(uid))) throw new Error('[[error:no-privileges]]')
  if (!(await db.sortedSetCard(`uid:${uid}:yuuids`))) throw new Error('[[error:no-privileges]]')

  if (User.bans && typeof User.bans.isBanned === 'function' && await User.bans.isBanned(uid)) throw new Error('[[error:user-banned]]')

  // Throws the forum's own message, with how long the mute lasts.
  if (typeof User.checkMuted === 'function') return User.checkMuted(uid)

  // Older NodeBB without checkMuted: mutedUntil is a timestamp, 0 means permanent.
  const { muted, mutedUntil } = (await User.getUserFields(uid, ['muted', 'mutedUntil'])) || {}
  const until = parseInt(mutedUntil, 10)
  if (muted && (until === 0 || until > Date.now())) throw new Error('[[error:no-privileges]]')
}

// Chat sent from the forum's chat widget.
// The sender is the logged-in user of the socket, never a name from the client.
function web (data, next) {
  const uid = data && data.socket ? parseInt(data.socket.uid, 10) : 0

  if (!(uid > 0)) return next(new Error('[[error:not-logged-in]]'))

  const sid = parseInt(data.sid, 10)
  if (isNaN(sid) || sid < 0) return next(new Error('[[error:invalid-data]]'))

  // Strip format codes, control characters and line breaks, since the
  // message is broadcast on the Minecraft server verbatim.
  const message = typeof data.message === 'string' ? clip(data.message.replace(/\u00a7.?/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), MAX_WEB_CHAT_LENGTH) : ''
  if (!message) return next(new Error('[[error:invalid-data]]'))

  checkCanChat(uid).then(() => sendWebChat(uid, sid, message, next), next)
}

function sendWebChat (uid, sid, message, next) {
  if (mustWait(uid)) return next(new Error('[[mi:error_chat_too_fast]]'))

  async.parallel({
    config: async.apply(db.getObject, `mi:server:${sid}:config`),
    name: async.apply(User.getUserField, uid, 'username'),
  }, (err, results) => {
    if (err) return next(err)
    if (!results.config || !results.name) return next(new Error('[[error:invalid-data]]'))
    // A server turned off in the ACP takes nothing from the forum.
    if (isServerDisabled(results.config)) return next(new Error('[[error:invalid-data]]'))

    const { name } = results

    sendWebChatToServer({sid, chat: {name, message}})

    createChat(sid, {type: 'web', uid, name, message, date: Date.now()}, next)
  })
}

// Chat from the Minecraft server. A player's message has the player's id and
// name. A broadcast, with type "broadcast", needs only the message; its name,
// if any, says where it came from, such as "Server" or "Dynmap".
const MAX_CHAT_LENGTH = 1024

function playerChat (data, next) {
  if (!(data && data.sid !== undefined && typeof data.message === 'string' && data.message)) return next()

  const type = data.type === 'broadcast' ? 'broadcast' : 'player'
  if (type === 'player' && !(data.id && data.name)) return next()

  // The name and id are shown with the message: only those a server can
  // really have. A broadcast's name, such as "Server", is checked the same.
  const id = type === 'player' ? trimUUID(String(data.id)) : ''
  if (type === 'player' && !(isReportedId(id) && isReportedName(data.name))) return next()

  const create = pocket => createChat(data.sid, {
    type,
    id,
    name: isReportedName(data.name) ? data.name : '',
    message: clip(data.message, MAX_CHAT_LENGTH),
    date: data.date,
    pocket,
  }, next)

  if (type !== 'player') return create(false)
  isPocketPlayer(data.sid, id, data.name).then(create, next)
}

// A pocket server sends its players' skins, and their faces are at another
// address. Its status says that it is one, and its players are listed with ids
// that start with "pocket:".
async function isPocketPlayer (sid, id, name) {
  if (await db.getObjectField(`mi:server:${sid}`, 'pocket')) return true
  return !!(await db.isSortedSetMember(`mi:server:${sid}:players`, `${name}:pocket:${id}`))
}

module.exports = { chat, chatPage, web, playerChat }
