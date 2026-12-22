const { db, Groups } = require('./nodebb')
const Logger = require('./logger')

const Privileges = require.main.require('./src/privileges')

// A forum privilege for sending chat from the chat widget to the Minecraft
// server, listed with the other global privileges in the ACP. Like core's
// chat privilege, administrators always have it.
const WEB_CHAT = 'mi:web-chat'

// The groups that get it when the plugin first starts: users with a
// confirmed email, and global moderators (named "Global Moderators" before
// NodeBB 4.17). Admins can change this in Manage > Privileges.
const DEFAULT_GROUPS = ['verified-users', Groups.GLOBAL_MODERATORS || 'Global Moderators']

// Set once the defaults are given, so a group an admin later takes the
// privilege from does not get it back at the next start.
const GIVEN_KEY = 'mi:privileges:webChatGiven'

// static:privileges.global.init
async function addGlobalPrivileges ({ privileges }) {
  privileges.set(WEB_CHAT, { label: '[[mi:privilege_web_chat]]', type: 'posting' })
}

async function giveDefaults () {
  if (await db.getObjectField('global', GIVEN_KEY)) return

  for (const group of DEFAULT_GROUPS) {
    if (await Groups.exists(group)) await Privileges.global.give([`groups:${WEB_CHAT}`], group)
  }

  await db.setObjectField('global', GIVEN_KEY, Date.now())
}

function init () {
  giveDefaults().catch(err => Logger.error('Could not give the web chat privilege to its default groups:', err))
}

async function canWebChat (uid) {
  if (!(parseInt(uid, 10) > 0)) return false
  return !!(await Privileges.global.can(WEB_CHAT, uid))
}

module.exports = {
  WEB_CHAT,
  DEFAULT_GROUPS,
  addGlobalPrivileges,
  giveDefaults,
  init,
  canWebChat,
}
