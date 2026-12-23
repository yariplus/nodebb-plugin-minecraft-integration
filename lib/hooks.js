const { User, db } = require('./nodebb')
const { buildAdminHeader } = require('./admin')
const Logger = require('./logger')

const { getPrefixByUid, getPlayersByUid, getPrimaryPlayerByUid } = require('./players')
const { parseFormatCodes, stripFormatCodes, escapeHTML } = require('./utils')

const Config = require('./config')
const PendingLink = require('./pending-link')
const { parsePost } = require('./placeholders')
const { getWidgets } = require('./widgets')
const async = require.main.require('async')

const Hooks = {
  static: {
    privileges: {
      global: {
        init: require('./privileges').addGlobalPrivileges,
      },
    },
    user: {
      // A deleted user's players are unlinked, so they no longer count as
      // linked, and the ranks the forum gave them are taken back. Their web
      // chat, which has their name, and what they voted on are removed.
      async delete ({ uid }) {
        // A user of another forum or site has an address as uid, and none of
        // this. The forum deletes them by the hundreds.
        if (!(parseInt(uid, 10) > 0)) return

        const steps = {
          'unlink the players': () => new Promise((resolve, reject) => require('./players').unlinkUser({ uid }, err => (err ? reject(err) : resolve()))),
          'remove the web chat': () => require('./chat').forgetUser(uid),
          'remove the votes': () => require('./votes').forgetUser(uid),
        }

        for (const what of Object.keys(steps)) {
          try {
            await steps[what]()
          } catch (err) {
            Logger.error(`Could not ${what} of deleted user uid ${uid}:`, err)
          }
        }
      },
    },
  },
  filter: {
    // Brings a guest who opened a "/link" key back to it after signing in or
    // registering.
    login: {
      check: PendingLink.onLoginCheck,
    },
    register: {
      check: PendingLink.onRegisterCheck,
    },
    scripts: {
      get (data, next) {
        next(null, data)
      }
    },
    admin: {
      header: {
        build: buildAdminHeader
      }
    },
    // Placeholders in posts: lib/placeholders.js.
    parse: {
      post: parsePost,
    },
    config: {
      // Sent with every page, to every visitor, so only what the client
      // script reads: whether to log to the browser console.
      get (config, next) {
        config.MinecraftIntegration = { debug: Config.settings.get('logLevel') === 'debug' }
        next(null, config)
      }
    },
    widgets: {
      getWidgets: getWidgets,
      // The widget areas of the server page.
      getAreas (areas, next) {
        ;[['header', 'Header'], ['sidebar', 'Sidebar'], ['footer', 'Footer']].forEach(([location, name]) => {
          areas.push({ name: `Minecraft Server Page ${name}`, template: 'mi/server.tpl', location })
        })
        next(null, areas)
      },
    },
    topic: {
      // Topics and replies both go through here, and so does the check for
      // the post queue, which runs first and would otherwise let a post in.
      async post (data) {
        if (parseInt(Config.settings.get('requireLink'), 10) !== 1) return data

        // A moderator accepting a queued post, whose author was let in.
        if (data && data.fromQueue) return data

        const uid = parseInt(data && data.uid, 10)

        // Guests are left to the forum's own privileges.
        if (!(uid > 0)) return data
        if (await User.isAdminOrGlobalMod(uid)) return data

        const linked = await db.sortedSetCard(`uid:${uid}:yuuids`)
        if (!linked) throw new Error('[[mi:error_link_required]]')

        return data
      }
    },
    posts: {
      // Adds the prefix and name of the author's primary player to each post.
      // Themes show these next to the author's name.
      async customProfileInfo (data) {
        const showPrefixes = parseInt(Config.settings.get('showPrefixes'), 10) === 1
        const showNames = parseInt(Config.settings.get('showDisplayNames'), 10) === 1

        if (!(showPrefixes || showNames) || !data || !Array.isArray(data.profile)) return data

        let player
        try {
          player = await getPrimaryPlayerByUid(data.uid)
        } catch (err) {
          return data
        }
        if (!player) return data

        let content = ''

        if (showPrefixes && player.prefix) {
          content += `<span class="mi-post-prefix">${parseFormatCodes(player.prefix)}</span>`
        }

        const name = stripFormatCodes(player.displayName).trim() || player.name
        if (showNames && name) {
          content += `<span class="mi-post-name" title="Minecraft"><i class="fa fa-cube"></i> <bdi>${escapeHTML(name)}</bdi></span>`
        }

        if (content) data.profile.push({ content: `<span class="mi-post-player">${content}</span>` })

        return data
      }
    },
    helpers: {
      // The data of a user's profile pages: adds the prefix of their primary
      // player, as HTML, for themes to show.
      async getUserDataByUserSlug (data) {
        if (parseInt(Config.settings.get('showPrefixes'), 10) !== 1 || !(data && data.userData)) return data

        // Not over a profile field of that name an admin made.
        if (await db.isSortedSetMember('user-custom-fields', 'prefix')) return data

        data.userData.prefix = await new Promise(resolve => getPrefixByUid(data.userData.uid, (err, prefix) => resolve(err ? '' : prefix)))
        return data
      },
    },
    user: {
      create (userData, callback) {
        // TODO: User creation, check for linked MC name and disallow.
        callback(null, userData)
      },
      profileMenu (data, next) {
        // A user of another forum or site has the address of their profile
        // there as uid, and can't link a player here.
        if (!(parseInt(data.uid, 10) > 0)) return next(null, data)

        data.links.push({
          id: 'minecraft',
          route: 'minecraft',
          icon: 'fa-cube',
          name: 'Minecraft',
          visibility: {
            self: true,
            other: true,
            moderator: true,
            globalMod: true,
            admin: true,
          },
        })
        next(null, data)
      }
    },
    users: {
    },
    group: {
      update (data, next) {
        next(null, data)
      }
    },
    middleware: {
      renderHeader (data, next) {
        const user = data.templateData && data.templateData.user

        // Guests and the admin header have no user to attach players to.
        if (!(user && user.uid)) return next(null, data)

        getPlayersByUid(user.uid, (err, players) => {
          user.players = (!err && players) || []

          user.players.forEach(player => user.player = player.isPrimary ? player : user.player)

          next(null, data)
        })
      },
    },
  },
  action: {
    notification: {
      // Sent on to linked players who are in game.
      pushed (data) {
        require('./notifications').onNotificationPushed(data)
      },
    },
    user: {
      loggedIn (uid) {
        Logger.debug(`User uid ${uid} logged in, checking avatar...`)
      // .setUserAvatar(uid)
      },
      set (data) {
        if (data.field === 'picture') {
          // .setUserAvatar(data.uid)
        }
      }
    },
    // Linked groups: lib/linked-groups.js.
    group: {
      join (data) { require('./linked-groups').onGroupJoin(data) },
      leave (data) { require('./linked-groups').onGroupLeave(data) },
      rename (data) { require('./linked-groups').onGroupRename(data) },
    },
    groups: {
      destroy (data) { require('./linked-groups').onGroupsDestroy(data) },
    },
  }
}

function setUserAvatar (uid) {
  User.getUserFields(uid, ['uuid', 'username', 'picture'], (err, fields) => {
    if (err) {
      Logger.error(`Could not check the avatar of user uid ${uid}:`, err)
    } else if (!fields.uuid) {
      Logger.debug(`User uid ${uid} does not have a UUID assigned, adding to refresh queue.`)
    // TODO: Add a refresh queue. :P
    } else {
      const picture = Config.settings.get('avatarCDN').replace('{username}', fields.username)
      if (picture !== fields.picture) {
        Logger.verbose(`Changing avatar for user ${uid}`)
        User.setUserFields(uid, {picture, uploadedpicture: picture}, err => {
          if (err) {
            Logger.error(`Could not change the avatar of user uid ${uid}:`, err)
          }
        })
      } else {
        Logger.debug(`User uid ${uid} has the correct avatar.`)
      }
    }
  })
}

module.exports = Hooks
