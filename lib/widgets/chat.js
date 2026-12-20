const { getChat } = require('../chat')
const { getPlayersByUid } = require('../players')
const { canWebChat } = require('../privileges')

function render (data, next) {
  let { sid, amount, uid, height, hideAvatars, hideTimes, hideBroadcasts, config } = data

  const showBroadcasts = hideBroadcasts !== 'on'

  getChat(sid, amount || 15, (err, chat) => {
    if (err) return next(err)

    getPlayersByUid(uid, (err, players) => {
      // The template's links and avatars need the forum's relative_path.
      chat.config = config
      chat.user = {}

      if (players && players.length) {
        chat.user.players = players
        chat.user.hasplayers = true
      }

      // The box for sending chat is shown only to users who may send it.
      canWebChat(uid).then(allowed => {
        chat.user.canChat = !!(allowed && chat.user.hasplayers)
        finish()
      }, () => finish())
    })

    function finish () {
      if (!showBroadcasts) chat.chats = chat.chats.filter(message => !message.isBroadcast)

      chat.showAvatars = hideAvatars !== 'on'
      chat.showTimes = hideTimes !== 'on'
      chat.showBroadcasts = showBroadcasts
      height = parseInt(height, 10)
      chat.height = height >= 60 && height <= 800 ? height : 200

      next(null, chat)
    }
  })
}

module.exports = { render }
