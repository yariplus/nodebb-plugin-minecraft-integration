const { addServerPageRoute, addServerAPIRoute, addWriteRoute, addSocketRoute } = require('./routes-helpers')

const { chat, chatPage, web, playerChat } = require('../controllers/controllers-chat')

module.exports = function () {
  addServerPageRoute('chat', chatPage)

  addServerAPIRoute('chat/:chats', chat)

  addWriteRoute('sid/:sid/chat', 'eventPlayerChat', playerChat)
  addWriteRoute('server/:serverslug/chat', 'eventPlayerChat', playerChat)

  addSocketRoute('eventWebChat', web)
}
