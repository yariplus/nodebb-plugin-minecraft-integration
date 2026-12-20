const Config = require('../config')
const Logger = require('../logger')

const { sendStatusToUsers, sendPlayerJoinToUsers, sendPlayerQuitToUsers } = require('../sockets')
const { trimUUID, parseVersion, getName, parseFormatCodes, escapeHTML } = require('../utils')
const { async, db } = require('../nodebb')

const { storePocketAvatar, ensureServerAvatars } = require('../avatars')

const {
  getServersSids,
  getServerStatus,
  getServerPings,
  getServerPlugins,
  getServerConfig,
  getServerIcon,
  setServerStatus,
  setScoreboard,
  setServerPlayers,
  setServerPing,
  isInstanceId,
  mergeInstanceStatus,
  stopInstance,
  setBackendStatus,
  stopBackend,
  addInstancePlayer,
  removeInstancePlayer,
} = require('../servers')

const {
  getUuidFromName,
  markSeen,
} = require('../players')

// By name, without regard to case. Lists are filtered to named items first,
// but a stored list from an older version may hold anything.
const nameOf = item => (item && typeof item.name === 'string' ? item.name.toLowerCase() : '')

function sortLex (a, b) {
  return nameOf(a) > nameOf(b) ? 1 : -1
}

// The items of a list sent by a server that are objects with a name.
const named = list => (Array.isArray(list) ? list : []).filter(item => item && typeof item === 'object' && typeof item.name === 'string' && item.name)

// The scoreboards sent with a status, with only the entries that have an id.
const cleanObjectives = objectives => (Array.isArray(objectives) ? objectives : [])
  .filter(objective => objective && typeof objective === 'object' && typeof objective.name === 'string' && objective.name)
  .map(objective => ({
    ...objective,
    entries: (Array.isArray(objective.entries) ? objective.entries : []).filter(entry => entry && typeof entry === 'object' && typeof entry.id === 'string'),
  }))

// A Bedrock player who joined through Geyser and Floodgate. Floodgate gives
// them an id that starts with sixteen zeros, which Mojang knows nothing of.
const isFloodgateId = id => /^0{16}[0-9a-f]{16}$/i.test(trimUUID(String(id || '')))

// The ids of all servers, as documented in docs/API.md.
function list (req, res, next) {
  getServersSids((err, sids) => {
    if (err) return next(err)
    res.render('mi/data', {data: sids})
  })
}

// The server's page. The API form of the route returns the status in `data`.
function getstatus (req, res, next) {
  const sid = parseInt(req.params.sid, 10)
  if (isNaN(sid)) return next()

  getServerConfig(sid, (err, config) => {
    // No such server.
    if (err || !config) return next()

    getServerStatus(sid, (err, server) => {
      if (!err && server) ensureServerAvatars(sid, (server.players || []).map(player => player && player.name))

      res.render('mi/server', buildServerPage(sid, config, err ? null : server))
    })
  })
}

// Everything the page shows is escaped here. It comes from the Minecraft
// server and its players, and the template prints it as it is.
function buildServerPage (sid, config, server) {
  const serverName = parseFormatCodes(config.name || '')

  const page = {
    data: server,
    sid,
    title: escapeHTML((config.name || '').replace(/[&\u00a7]./g, '')),
    serverName,
    hasStatus: !!server,
  }

  if (!server) return page

  return {
    ...page,
    isServerOnline: server.isServerOnline,
    onlinePlayers: server.onlinePlayers,
    maxPlayers: server.maxPlayers,
    motd: parseFormatCodes(server.motd || ''),
    address: escapeHTML(server.address || ''),
    version: server.version && server.version !== 'unknown' ? escapeHTML(server.version) : '',
    players: (server.players || []).filter(player => player && player.name).map(player => ({ name: escapeHTML(player.name), afk: player.afk === true })),
    pluginList: (Array.isArray(server.pluginList) ? server.pluginList : []).filter(plugin => plugin && plugin.name).map(plugin => ({
      name: escapeHTML(plugin.name),
      version: escapeHTML(plugin.version || ''),
    })),
  }
}

function pings (req, res) {
  const sid = parseInt(req.params.sid, 10)
  if (isNaN(sid)) return res.redirect('/')

  // The number of pings to return, newest first.
  let amount = parseInt(req.params.last, 10)
  if (!(amount > 0)) amount = 30
  if (amount > 1440) amount = 1440

  getServerPings(sid, amount - 1, (err, pings) => {
    res.render('mi/data', {data: err ? [] : pings})
  })
}

function plugins (req, res) {
  let sid = parseInt(req.params.sid, 10)
  if (sid === NaN) return res.redirect('/')

  getServerPlugins(sid, (err, plugins) => {
    res.render('mi/data', {data: plugins})
  })
}

// The server's icon as an image, or 404 if it has none.
function icon (req, res) {
  const sid = parseInt(req.params.sid, 10)
  if (isNaN(sid)) return res.status(404).end()

  getServerIcon(sid, (err, base) => {
    if (err || !base) return res.status(404).end()

    const buffer = Buffer.from(base, 'base64')

    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': buffer.length,
    })
    res.end(buffer)
  })
}

// Server will send one ping a second. The time is the forum's: the server's
// clock may be off, and a server is online while its pings keep coming.
function ping (data, next) {
  setServerPing(data.sid, Date.now(), next)
}

// Forum will receive one status event a minute.
function status (data, next) {
  // Data from Minecraft server.
  let {
    sid,
    timestamp,
    tps,
    version,
    name,
    gametype,
    map,
    motd,
    players,
    onlinePlayers,
    maxPlayers,
    plugins,
    mods,
    icon,
    objectives,
    pocket,
    servers,
    placeholders,
    instance,
  } = data

  let playersJSON, pluginsJSON, modsJSON

  // The forum's time, not the one the server sent: the server's clock may be
  // off. The minute of the graphs.
  const lastPing = Date.now()
  timestamp = Math.floor(lastPing / 60000) * 60000

  // Set arrays. A server with no one online may send no players list.
  // Items that are not named objects are left out.
  players = named(players).filter(player => (typeof player.id === 'string' && player.id) || typeof player.id === 'number')
  plugins = named(plugins)
  mods = named(mods)
  objectives = cleanObjectives(objectives)

  // Only text: it is stored, and sent back as an image.
  if (typeof icon !== 'string') icon = ''

  // Trim UUIDs to Mojang format. Set pocket skins.
  players.forEach(player => {
    player.id = trimUUID(String(player.id))
    if (pocket) {
      player.id = 'pocket:' + player.id
      if (player.skin) storePocketAvatar(player.name, player.skin)
    }

    // Stored apart. Kept in the status, it would be stored again with each
    // minute's players and sent to every page.
    delete player.skin
  })

  // Sort arrays.
  players = players.sort(sortLex)
  plugins = plugins.sort(sortLex)
  mods = mods.sort(sortLex)

  // A proxy lists the servers behind it, so that those nobody is on are
  // shown too. Its players each name the server they are on.
  const serverNames = (Array.isArray(servers) ? servers : [])
    .map(server => (server && typeof server === 'object' ? server.name : server))
    .filter(name => typeof name === 'string' && name.length && name.length <= 64)
    .slice(0, 100)

  // The proxies of a network can share this API key, each sending its own
  // players. The forum shows the players of all of them, the sum of their
  // limits, their plugins, and one proxy's MOTD, icon and version.
  if (!isInstanceId(instance)) return store(players, serverNames)

  const info = { tps, version, name, gametype, map, motd, icon }
  mergeInstanceStatus(sid, instance, { players, servers: serverNames, maxPlayers, info, plugins, mods }, (err, merged) => {
    if (err) return next(err)

    onlinePlayers = Math.max(parseInt(onlinePlayers, 10) || 0, merged.players.length)
    maxPlayers = merged.maxPlayers
    if (merged.info) ({ tps, version, name, gametype, map, motd, icon } = merged.info)
    plugins = merged.plugins.sort(sortLex)
    mods = merged.mods.sort(sortLex)
    store(merged.players.sort(sortLex), merged.servers)
  })

  function store (players, serverNames) {
    // Values the server resolved with a placeholder plugin, such as
    // PlaceholderAPI, by name without the percent signs.
    const placeholderValues = {}
    if (placeholders && typeof placeholders === 'object' && !Array.isArray(placeholders)) {
      Object.keys(placeholders).slice(0, 100).forEach(name => {
        const value = placeholders[name]
        if (/^[a-z0-9_.:-]{1,64}$/i.test(name) && (typeof value === 'string' || typeof value === 'number')) placeholderValues[name] = String(value).slice(0, 256)
      })
    }

    // Stringify arrays.
    playersJSON = JSON.stringify(players)
    pluginsJSON = JSON.stringify(plugins)
    modsJSON = JSON.stringify(mods)

    // Set scoreboards
    setScoreboard(sid, objectives, timestamp, () => {})

    // Stored status is strings only.
    let status = {
      sid,
      timestamp,
      tps,
      version,
      name,
      gametype,
      map,
      motd,
      players: playersJSON,
      // Read back as `pluginList` and `modList` by getServerStatus and getServerPlugins.
      pluginList: pluginsJSON,
      modList: modsJSON,
      hasPlugins: plugins.length ? '1' : '0',
      hasMods: mods.length ? '1' : '0',
      onlinePlayers,
      maxPlayers,
      icon,
      pocket,
      serverList: JSON.stringify(serverNames),
      placeholders: JSON.stringify(placeholderValues),
    }

    markSeen(players)

    // Stored now, so that the pages that show these players find them.
    if (!pocket) ensureServerAvatars(sid, players.map(player => player.name))

    async.waterfall([
      async.apply(setServerPlayers, sid, players, timestamp),
      async.apply(setServerStatus, sid, status, timestamp),
      async.apply(setServerPing, sid, lastPing),
      async.apply(getServerStatus, sid),
    ], (err, status) => {
      if (err) return next(err)
      sendStatusToUsers(status)
      next()
    })
  }
}

// A server behind a proxy that shares its API key: what the proxy can't
// know, each minute. Never changes the proxy's players, limit, server list,
// MOTD, icon or version. Its own event, so that an older forum refuses it
// instead of taking it for a full status.
function backendStatus (data, next) {
  const { sid, instance, server, name, tps, gametype, map, plugins, mods, objectives, placeholders } = data

  if (!isInstanceId(instance)) return next(new Error('Invalid data sent to backendStatus()'))

  const text = (value, length) => (typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, length) : '')
  const items = list => named(list)
    .slice(0, 500)
    .map(item => ({ name: item.name.slice(0, 128), version: text(item.version, 64) }))

  const placeholderValues = {}
  if (placeholders && typeof placeholders === 'object' && !Array.isArray(placeholders)) {
    Object.keys(placeholders).slice(0, 100).forEach(key => {
      const value = placeholders[key]
      if (/^[a-z0-9_.:-]{1,64}$/i.test(key) && (typeof value === 'string' || typeof value === 'number')) placeholderValues[key] = String(value).slice(0, 256)
    })
  }

  const report = {
    server: text(server, 64).trim(),
    name: text(name, 128),
    tps: text(tps, 16),
    gametype: text(gametype, 64),
    map: text(map, 128),
    plugins: items(plugins).sort(sortLex),
    mods: items(mods).sort(sortLex),
    placeholders: placeholderValues,
  }

  // Scoreboards are kept by name for the whole server, as a standalone
  // server's are. Backends with one of the same name take turns.
  // By the forum's clock, as a status's are.
  const timestamp = Math.floor(Date.now() / 60000) * 60000
  setScoreboard(sid, cleanObjectives(objectives), timestamp, () => {})

  setBackendStatus(sid, instance, report, err => {
    if (err) return next(err)

    getServerStatus(sid, (err, status) => {
      if (!err) sendStatusToUsers(status)
      next()
    })
  })
}

function join (data, next) {
  // TODO: Refactor ideas
  // const {
    // sid,
    // isPocket,
    // player: {
      // id,
      // name,
      // displayName,
      // prefix,
      // suffix,
      // primaryGroup,
      // playtime,
      // skin,
    // },
  // } = data

  const {
    sid,
    id,
    name,
    displayName,
    prefix,
    suffix,
    primaryGroup,
    playtime,
    skin,
    pocket,
    instance,
    server,
  } = data

  // Required fields.
  if (!(sid !== undefined && typeof id === 'string' && id && typeof name === 'string' && name && displayName)) {
    next(new Error('Invalid data sent to join()'))
    Logger.debug('Invalid join event:', { sid, id, name, displayName })
    return
  }

  // Check for proper uuid. A Bedrock player of Floodgate has no Mojang
  // profile to check against.
  const checkPlayer = next => (pocket || isFloodgateId(id) ? next() : getUuidFromName(name, next))

  checkPlayer((err, _id) => {
    // Exit if using an offline name and the server is not pocket.
    if (!pocket && !isFloodgateId(id) && (err || _id !== id)) return next(err || new Error('Offline servers not supported.'))

    if (pocket) {
      // Store uuid in the cache.
      db.set(`mi:name:pocket:${name}`, id)
      db.expire(`mi:name:pocket:${name}`, Config.getPlayerExpiry())
    }

    markSeen([{id, name}])

    // Fetched now, so that it is stored when the forum's pages ask for it.
    if (!pocket) ensureServerAvatars(sid, [name])

    // A pocket server sends the skin with the player. It is stored before the
    // forum's pages are told, so that the picture they ask for is the face.
    const storeSkin = next => (pocket && typeof skin === 'string' && skin ? storePocketAvatar(name, skin, next) : next())

    storeSkin(() => {
      async.parallel([
        async.apply(db.sortedSetAdd, `mi:server:${sid}:players`, 0, `${name}:${id}`),
        async.apply(db.setObject, `yuuid:${id}`, {id, name, displayName, prefix, suffix, primaryGroup, playtime}),
        // With the id the status events give pocket players, so that the
        // pages match this player to the one in the next status.
        async.apply(sendPlayerJoinToUsers, {sid, player: {id: pocket ? `pocket:${trimUUID(id)}` : id, name}}),
        // One of the instance's players until its next status, so that another
        // proxy's status sent before then doesn't leave them out.
        next => {
          if (!isInstanceId(instance)) return next()
          const player = {id: pocket ? `pocket:${trimUUID(id)}` : trimUUID(id), name, displayName}
          if (typeof server === 'string' && server.length <= 64) player.server = server
          addInstancePlayer(sid, instance, player, next)
        },
      ], err => {
        if (err) return next(err)

        // Unread forum notifications, for a linked player.
        require('../notifications').onPlayerJoin(sid, id, name)

        // The player's forum user, or null, so that the server knows at once
        // whether the player is linked.
        require('../users').getUserFromUuid(id, (err, user) => next(null, { user: (!err && user) || null }))
      })
    })
  })
}

function quit (data, next) {
  const {
    sid,
    id,
    name,
  } = data

  if (!(sid !== undefined && typeof id === 'string' && id && typeof name === 'string' && name)) return next(new Error('Invalid data sent to quit()'))

  // A pocket player is known by the id its join stored under its name, as a
  // pocket name has no Mojang uuid to check against.
  const checkPlayer = next => db.get(`mi:name:pocket:${name}`, (err, pocketId) => {
    if (err) return next(err)
    if (data.pocket || (pocketId && pocketId === id)) return next(null, true)
    // A Bedrock player of Floodgate, listed as any other player.
    if (isFloodgateId(id)) return next(null, false)

    getUuidFromName(name, (err, _id) => next(err || (_id !== id ? new Error('Offline servers not currently supported.') : null), false))
  })

  checkPlayer((err, pocket) => {
    if (err) return next(err)

    markSeen([{id, name}])

    async.parallel([
      async.apply(db.sortedSetRemove, `mi:server:${sid}:players`, `${name}:${id}`),
      // Gone from the network, whichever proxy said so.
      async.apply(removeInstancePlayer, sid, [trimUUID(id), `pocket:${trimUUID(id)}`]),
      // With the id the join and status events gave the pages.
      async.apply(sendPlayerQuitToUsers, {sid, player: {id: pocket ? `pocket:${trimUUID(id)}` : id, name}})
    ], next)
  })
}

// The most players a stop can name.
const MAX_STOP_PLAYERS = 1000

// The players a server that is shutting down names in its stop, which quit
// with it: ids, with or without dashes, or {id, name}. Calls back with
// whether any was online.
function removePlayers (sid, ids, next) {
  ids = ids
    .map(player => (player && typeof player === 'object' ? player.id : player))
    .filter(id => typeof id === 'string' && id)
    .map(id => trimUUID(id))

  if (!ids.length) return next(null, false)

  const forms = new Set([...ids, ...ids.map(id => `pocket:${id}`)])
  const key = `mi:server:${sid}:players`

  db.getSortedSetRange(key, 0, -1, (err, members) => {
    if (err) return next(err)

    // Each member is "name:id".
    const gone = (members || []).map(member => {
      const at = member.indexOf(':')
      return { member, name: member.slice(0, at), id: member.slice(at + 1) }
    }).filter(player => forms.has(player.id))

    markSeen(gone.filter(player => !player.id.startsWith('pocket:')))

    async.series([
      next => (gone.length ? db.sortedSetRemove(key, gone.map(player => player.member), next) : next()),
      async.apply(removeInstancePlayer, sid, [...forms]),
    ], err => {
      if (err) return next(err)

      gone.forEach(({ id, name }) => sendPlayerQuitToUsers({ sid, player: { id, name } }))

      next(null, gone.length > 0)
    })
  })
}

// A server is shutting down. Its stop may name the players who were online,
// in `players`, instead of a quit for each, which many at once could not
// send. An instance sharing its server's API key with others also sends its
// `instance`. A proxy's players stop counting at once, instead of when its
// status is overdue. A backend's details go, and the proxy's players stay.
function stop (data, next) {
  const { sid, instance, players } = data

  const hasPlayers = Array.isArray(players)
  if (!isInstanceId(instance) && !hasPlayers) return next(new Error('Invalid data sent to stop()'))
  if (hasPlayers && players.length > MAX_STOP_PLAYERS) return next(new Error('Too many players sent to stop()'))

  const sendStatus = () => getServerStatus(sid, (err, status) => {
    if (!err) sendStatusToUsers(status)
    next()
  })

  removePlayers(sid, hasPlayers ? players : [], (err, removed) => {
    if (err) return next(err)

    if (!isInstanceId(instance)) return removed ? sendStatus() : next()

    stopBackend(sid, instance, (err, wasBackend) => {
      if (err) return next(err)
      if (wasBackend) return sendStatus()

      stopInstance(sid, instance, (err, left) => {
        if (err) return next(err)
        if (!left && !removed) return next()
        sendStatus()
      })
    })
  })
}

module.exports = {
  stop,
  list,
  getstatus,
  pings,
  plugins,
  icon,
  ping,
  status,
  backendStatus,
  join,
  quit,
}
