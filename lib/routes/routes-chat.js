const { addAPIRoute, addPageRoute, addWriteRoute, addSocketRoute } = require('./routes-helpers')

const { chat, web, playerChat } = require('../controllers/controllers-chat')

module.exports = function () {
  addPageRoute('sid/:sid/chat', chat)
  addPageRoute('server/:serverslug/chat', chat)

  addAPIRoute('sid/:sid/chat/:chats', chat)
  addAPIRoute('server/:serverslug/chat/:chats', chat)

  addWriteRoute('sid/:sid/chat', 'eventPlayerChat', playerChat)
  addWriteRoute('server/:serverslug/chat', 'eventPlayerChat', playerChat)

  addSocketRoute('eventWebChat', web)
}
