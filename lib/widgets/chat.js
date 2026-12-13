const { getChat } = require('../chat')
const { getPlayersByUid } = require('../players')

function render (data, next) {
  let { sid, amount, uid, height, hideAvatars, hideTimes, hideBroadcasts } = data

  const showBroadcasts = hideBroadcasts !== 'on'

  getChat(sid, amount || 15, (err, chat) => {
    if (err) return next(err)

    getPlayersByUid(uid, (err, players) => {
      chat.user = {}

      if (players && players.length) {
        chat.user.players = players
        chat.user.hasplayers = true
      }

      if (!showBroadcasts) chat.chats = chat.chats.filter(message => !message.isBroadcast)

      chat.showAvatars = hideAvatars !== 'on'
      chat.showTimes = hideTimes !== 'on'
      chat.showBroadcasts = showBroadcasts
      height = parseInt(height, 10)
      chat.height = height >= 60 && height <= 800 ? height : 200

      next(null, chat)
    })
  })
}

module.exports = { render }
