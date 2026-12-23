const Config = require('../config')
const Logger = require('../logger')

const { forVisitors, sendStatusToUsers, sendPlayerJoinToUsers, sendPlayerQuitToUsers } = require('../sockets')
const { trimUUID, parseVersion, parseFormatCodes, stripFormatCodes, escapeHTML, clip, isFloodgateId, isReportedName, isReportedId } = require('../utils')
const { async, db } = require('../nodebb')

const { getChats } = require('../chat')
const { storePocketAvatar, ensureServerAvatars } = require('../avatars')
const { serverIcon } = require('../pictures')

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
  inServerOrder,
} = require('../servers')
const { inOrder } = require('../in-order')

const {
  admitPlayers,
  checkUuidOfName,
  markSeen,
  updatePlayers,
} = require('../players')
const { isTrustedSid } = require('../trust')

// Case-insensitive sort by name. New lists only contain named items, but
// lists stored by older versions might contain anything.
const nameOf = item => (item && typeof item.name === 'string' ? item.name.toLowerCase() : '')

function sortLex (a, b) {
  return nameOf(a) > nameOf(b) ? 1 : -1
}

// The items of a list sent by a server that are objects with a name.
const named = list => (Array.isArray(list) ? list : []).filter(item => item && typeof item === 'object' && typeof item.name === 'string' && item.name)

// What a server sends is stored, kept for a day in the per-minute pings, and
// sent to everyone viewing the forum. So only the fields the forum uses are
// kept, each of a length the game's own data has, and lists are limited.
// Anyone with the server's API key could otherwise make the database grow,
// or make each visitor download a megabyte with every status.

// Text a server sent, at most `length` characters. Anything else is ''.
const text = (value, length) => (typeof value === 'string' || typeof value === 'number' ? clip(value, length) : '')

// A plugin or mod list: {name, version}, at most 500 of them.
const items = list => named(list)
  .slice(0, 500)
  .map(item => ({ name: clip(item.name, 128), version: text(item.version, 64) }))

// A player's name and id, as utils.js checks them.
const isName = isReportedName
const isId = isReportedId

const MAX_STATUS_PLAYERS = 5000

// The fields of a player in a status, as the server plugins send them.
function cleanPlayer (player) {
  const clean = { id: trimUUID(String(player.id)), name: player.name }

  ;['displayName', 'prefix', 'suffix'].forEach(field => { if (typeof player[field] === 'string') clean[field] = clip(player[field], 256) })
  if (typeof player.primaryGroup === 'string') clean.primaryGroup = clip(player.primaryGroup, 64)
  if (Array.isArray(player.groups)) clean.groups = player.groups.filter(group => typeof group === 'string').slice(0, 50).map(group => clip(group, 64))
  if (typeof player.server === 'string' && player.server.length <= 64) clean.server = clip(player.server, 64)
  if (typeof player.afk === 'boolean') clean.afk = player.afk

  // Milliseconds. setServerPlayers checks it, and counts the minutes itself
  // for a player sent without one.
  if (player.playtime) clean.playtime = typeof player.playtime === 'number' ? player.playtime : String(player.playtime).slice(0, 32)

  return clean
}

// The scoreboards sent with a status: at most 100, each with its highest
// 1000 scores, the most a widget shows. Only the entries that have an id.
const MAX_OBJECTIVES = 100
const MAX_OBJECTIVE_ENTRIES = 1000

const cleanObjectives = objectives => (Array.isArray(objectives) ? objectives : [])
  .filter(objective => objective && typeof objective === 'object' && typeof objective.name === 'string' && objective.name)
  .slice(0, MAX_OBJECTIVES)
  .map(objective => ({
    name: objective.name,
    displayname: clip(typeof objective.displayname === 'string' ? objective.displayname : objective.name, 128),
    entries: (Array.isArray(objective.entries) ? objective.entries : [])
      .filter(entry => entry && typeof entry === 'object' && isId(entry.id))
      .map(entry => ({ id: entry.id, name: isName(entry.name) ? entry.name : '', score: Number(entry.score) || 0 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_OBJECTIVE_ENTRIES),
  }))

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

// Escape everything here. It comes from the Minecraft server and its
// players, and the template outputs it unescaped.
function buildServerPage (sid, config, server) {
  const serverName = parseFormatCodes(config.name || '')

  const page = {
    data: server,
    sid,
    // NodeBB shows single brackets written as entities as they are written.
    title: escapeHTML(stripFormatCodes(config.name)).replace(/&lsqb;(?!&lsqb;)/g, '[').replace(/&rsqb;(?!&rsqb;)/g, ']'),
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

// The getUpdates socket call, for a page whose connection was lost: the
// statuses of the servers it shows, as the mi.status event has them, and the
// newest messages of the chats it shows. {sids, chats}, both lists of ids.
const MAX_UPDATED_SERVERS = 10
const MAX_UPDATED_CHATS = 50

function getUpdates (data, next) {
  const ids = list => [...new Set((Array.isArray(list) ? list : []).map(sid => parseInt(sid, 10)).filter(sid => sid >= 0))].slice(0, MAX_UPDATED_SERVERS)

  // One that was deleted, or can't be read, is left out.
  const readStatus = (sid, next) => getServerStatus(sid, (err, status) => next(null, err ? null : status))
  const readChats = (sid, next) => readStatus(sid, (err, status) => {
    if (!status || status.disabled) return next(null, null)
    getChats(sid, MAX_UPDATED_CHATS, (err, chats) => next(null, err ? null : chats))
  })

  async.parallel({
    statuses: next => async.map(ids(data && data.sids), readStatus, next),
    chats: next => async.map(ids(data && data.chats), readChats, next),
  }, (err, { statuses, chats }) => next(err, { statuses: statuses.filter(Boolean).map(forVisitors), chats: chats.filter(Boolean) }))
}

function pings (req, res, next) {
  const sid = parseInt(req.params.sid, 10)
  if (isNaN(sid)) return next()

  // The number of pings to return, newest first.
  let amount = parseInt(req.params.last, 10)
  if (!(amount > 0)) amount = 30
  if (amount > 1440) amount = 1440

  getServerPings(sid, amount - 1, (err, pings) => {
    res.render('mi/data', {data: err ? [] : pings})
  })
}

function plugins (req, res, next) {
  const sid = parseInt(req.params.sid, 10)
  if (isNaN(sid)) return next()

  getServerPlugins(sid, (err, plugins) => {
    res.render('mi/data', {data: err ? [] : plugins})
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
  players = named(players)
    .filter(player => isName(player.name) && (isId(player.id) || (typeof player.id === 'number' && Number.isFinite(player.id))))
    .slice(0, MAX_STATUS_PLAYERS)
  plugins = items(plugins)
  mods = items(mods)
  objectives = cleanObjectives(objectives)

  // Only a PNG of an icon's size: it is stored, and sent back as an image.
  icon = serverIcon(icon)

  tps = text(tps, 16)
  version = text(version, 256)
  name = text(name, 128)
  gametype = text(gametype, 64)
  map = text(map, 128)
  motd = text(motd, 4096)
  onlinePlayers = Math.max(0, parseInt(onlinePlayers, 10) || 0)
  maxPlayers = Math.max(0, parseInt(maxPlayers, 10) || 0)
  // Left out unless set: the widgets take any stored value for a pocket server.
  pocket = pocket ? 1 : undefined

  // Only the fields the forum uses, with UUIDs trimmed to Mojang's format.
  // A pocket server's skins are stored apart: kept in the status, they would
  // be stored again with each minute's players and sent to every page.
  players = players.map(player => {
    const clean = cleanPlayer(player)

    if (pocket) {
      clean.id = 'pocket:' + clean.id
      if (player.skin) storePocketAvatar(player.name, player.skin)
    }

    return clean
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
    .map(name => clip(name, 64))
    .slice(0, 100)

  // The proxies of a network can share this API key, each sending its own
  // players. The forum shows the players of all of them, the sum of their
  // limits, their plugins, and one proxy's MOTD, icon and version.
  inServerOrder(sid, next => {
    if (!isInstanceId(instance)) return store(players, serverNames, next)

    const info = { tps, version, name, gametype, map, motd, icon }
    mergeInstanceStatus(sid, instance, { players, servers: serverNames, maxPlayers, info, plugins, mods }, (err, merged) => {
      if (err) return next(err)

      onlinePlayers = Math.max(parseInt(onlinePlayers, 10) || 0, merged.players.length)
      maxPlayers = merged.maxPlayers
      if (merged.info) ({ tps, version, name, gametype, map, motd, icon } = merged.info)
      plugins = merged.plugins.sort(sortLex)
      mods = merged.mods.sort(sortLex)
      store(merged.players.sort(sortLex), merged.servers, next)
    })
  }, next)

  function store (players, serverNames, next) {
    // Values the server resolved with a placeholder plugin, such as
    // PlaceholderAPI, by name without the percent signs.
    const placeholderValues = {}
    if (placeholders && typeof placeholders === 'object' && !Array.isArray(placeholders)) {
      Object.keys(placeholders).slice(0, 100).forEach(name => {
        const value = placeholders[name]
        if (/^[a-z0-9_.:-]{1,64}$/i.test(name) && (typeof value === 'string' || typeof value === 'number')) placeholderValues[name] = clip(value, 256)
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
      // With the rest, so that the server is never stored without it, which
      // is offline.
      lastPing,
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

    updatePlayers(sid, players, err => { if (err) Logger.error(`Could not store what server ${sid} sent of its players:`, err) })

    // Stored now, so that the pages that show these players find them.
    if (!pocket) ensureServerAvatars(sid, players.map(player => player.name))

    async.waterfall([
      async.apply(admitPlayers, sid, players),
      (admitted, next) => {
        markSeen(admitted)
        setServerPlayers(sid, players, timestamp, next, admitted)
      },
      async.apply(setServerStatus, sid, status, timestamp),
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

  const placeholderValues = {}
  if (placeholders && typeof placeholders === 'object' && !Array.isArray(placeholders)) {
    Object.keys(placeholders).slice(0, 100).forEach(key => {
      const value = placeholders[key]
      if (/^[a-z0-9_.:-]{1,64}$/i.test(key) && (typeof value === 'string' || typeof value === 'number')) placeholderValues[key] = clip(value, 256)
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

  inServerOrder(sid, next => setBackendStatus(sid, instance, report, err => {
    if (err) return next(err)

    getServerStatus(sid, (err, status) => {
      if (!err) sendStatusToUsers(status)
      next()
    })
  }), next)
}

// Tells the pages that a player joined or quit, with how many are online now:
// a widget without avatars can't tell whether it has counted the player.
function sendPlayerEvent (send, sid, player, next) {
  db.sortedSetCard(`mi:server:${sid}:players`, (err, count) => {
    send(err ? { sid, player } : { sid, player, onlinePlayers: parseInt(count, 10) || 0 }, next)
  })
}

// Listed players who quit were seen, unless the server reports too many new ones.
function markAdmitted (sid, players) {
  admitPlayers(sid, players, (err, admitted) => {
    if (err) return Logger.error(`Could not store when players of server ${sid} were seen:`, err)
    markSeen(admitted)
  })
}

// A player's joins and quits are handled in the order they came, also those of
// different servers. Checking a player with Mojang can take a while, and one
// who quit before then would otherwise be listed as online after leaving, or
// a proxy's join be taken for a later one than that of the server behind it.
const inPlayerOrder = handle => (data, next) => {
  if (!data || !isId(data.id)) return handle(data, next)
  inOrder(`player:${trimUUID(data.id)}`, next => handle(data, next), next)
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
  if (!(sid !== undefined && isId(id) && isName(name) && displayName)) {
    next(new Error('Invalid data sent to join()'))
    Logger.debug('Invalid join event:', { sid, id, name, displayName })
    return
  }

  // Check for proper uuid. A Bedrock player of Floodgate has no Mojang
  // profile to check against.
  const checkPlayer = next => (pocket || isFloodgateId(id) ? next(null, id) : checkUuidOfName(name, id, next))

  checkPlayer((err, _id) => {
    // Exit if using an offline name and the server is not pocket.
    if (!pocket && !isFloodgateId(id) && (err || _id !== id)) return next(err || new Error('Offline servers not supported.'))

    // Fetched now, so that it is stored when the forum's pages ask for it.
    if (!pocket) ensureServerAvatars(sid, [name])

    const listedId = pocket ? `pocket:${trimUUID(id)}` : trimUUID(id)

    // A pocket server sends the skin with the player. It is stored before the
    // forum's pages are told, so that the picture they ask for is the face.
    const storeSkin = next => (pocket && typeof skin === 'string' && skin ? storePocketAvatar(name, skin, next) : next())

    // One of too many new players is listed, and nothing else is stored of them.
    storeSkin(() => admitPlayers(sid, [{id: listedId, name}], (err, admitted) => {
      if (err) return next(err)
      const isAdmitted = admitted.length > 0

      if (pocket && isAdmitted) {
        // Store uuid in the cache.
        // Read when they quit, however long they played.
        const key = `mi:name:pocket:${name}`
        db.set(key, id, () => db.expire(key, 60 * 60 * 24 * 30))
      }

      if (isAdmitted) markSeen([{id, name}])

      inServerOrder(sid, next => async.parallel([
        next => {
          if (!isAdmitted) return next()
          storeJoin(sid, {id, name, displayName, prefix, suffix, primaryGroup, playtime}, pocket || isFloodgateId(id), next)
        },
        // With the id the status events give pocket players, so that nobody
        // is listed twice, and the pages match this player to the one in the
        // next status.
        next => db.sortedSetAdd(`mi:server:${sid}:players`, 0, `${name}:${listedId}`, err => {
          if (err) return next(err)
          sendPlayerEvent(sendPlayerJoinToUsers, sid, {id: listedId, name}, next)
        }),
        // One of the instance's players until its next status, so that another
        // proxy's status sent before then doesn't leave them out.
        next => {
          if (!isInstanceId(instance)) return next()
          const player = {id: listedId, name, displayName}
          if (typeof server === 'string' && server.length <= 64) player.server = clip(server, 64)
          addInstancePlayer(sid, instance, player, next)
        },
      ], next), err => {
        if (err) return next(err)

        // Unread forum notifications, for a linked player.
        require('../notifications').onPlayerJoin(sid, id, name)

        // The player's forum user, or null, so that the server knows at once
        // whether the player is linked.
        require('../users').getUserFromUuid(id, (err, user) => next(null, { user: (!err && user) || null }))
      })
    }))
  })
}

// Stores the player who joined, and the server as the one they joined last.
// Of a server that isn't trusted only the id and name are stored, as the
// player may be linked, or be linked later. unchecked: Mojang doesn't know the
// player, so that such a server doesn't rename one who is stored already.
function storeJoin (sid, player, unchecked, next) {
  const { id, name } = player
  const key = `yuuid:${id}`

  isTrustedSid(sid).then(async trusted => {
    if (trusted) await db.setObject(key, { ...joinFields(player), joinedSid: String(sid) })
    else if (!unchecked || !(await db.getObjectField(key, 'name'))) await db.setObject(key, { id, name })
  }).then(() => next(), next)
}

// What a join stores of the player: the fields the server sent, as text of
// the length the game's own has.
function joinFields (fields) {
  const stored = { id: fields.id, name: fields.name }
  const lengths = { displayName: 256, prefix: 256, suffix: 256, primaryGroup: 64, playtime: 32 }

  Object.keys(lengths).forEach(field => {
    if (fields[field] !== undefined && fields[field] !== null) stored[field] = text(fields[field], lengths[field])
  })

  return stored
}

// Each member of a server's player list is "name:id". A pocket player's id
// has a colon of its own.
const parseMember = member => {
  const at = member.indexOf(':')
  return { member, name: member.slice(0, at), id: member.slice(at + 1) }
}

// The members of a server's player list that are this player:
// [{member, name, id}]. ids are the forms the player might be stored as.
function findListed (sid, name, ids, next) {
  const key = `mi:server:${sid}:players`
  const members = ids.map(id => `${name}:${id}`)

  db.sortedSetScores(key, members, (err, scores) => {
    if (err) return next(err)

    const listed = members.filter((member, i) => scores[i] !== null && scores[i] !== undefined)
    if (listed.length) return next(null, listed.map(parseMember))

    // Listed with the name in another case, or the one from before a rename.
    // Only read as a whole now: the list can be long, and quits many.
    const forms = new Set(ids.map(id => id.toLowerCase()))
    db.getSortedSetRange(key, 0, -1, (err, all) => {
      if (err) return next(err)
      next(null, (all || []).map(parseMember).filter(player => forms.has(trimUUID(player.id).toLowerCase())))
    })
  })
}

// A quit of a player the forum doesn't show as online there tells nobody
// anything and stores nothing: the server left them out of its statuses and
// joins because they are hidden, and their quit would give them away.
function quit (data, next) {
  const {
    sid,
    id,
    name,
  } = data

  if (!(sid !== undefined && isId(id) && isName(name))) return next(new Error('Invalid data sent to quit()'))

  // Under any id an earlier version listed them with.
  const ids = [...new Set([id, trimUUID(id), `pocket:${trimUUID(id)}`])]
  // Not shown, but an instance's stored players could still bring them back.
  const forget = next => removeInstancePlayer(sid, ids, err => next(err))

  // A pocket player is known by the id its join stored under its name, as a
  // pocket name has no Mojang uuid to check against.
  const checkPlayer = next => db.get(`mi:name:pocket:${name}`, (err, pocketId) => {
    if (err) return next(err)
    if (data.pocket || (pocketId && pocketId === id)) return next(null, true)
    // A Bedrock player of Floodgate, listed as any other player.
    if (isFloodgateId(id)) return next(null, false)

    checkUuidOfName(name, id, (err, _id) => next(err || (_id !== id ? new Error('Offline servers not currently supported.') : null), false))
  })

  // Looked for first, so that Mojang isn't asked about a player who isn't
  // listed, and in the server's order, so that a status that came before the
  // quit has listed its players.
  inServerOrder(sid, next => findListed(sid, name, ids, (err, listed) => {
    if (err || listed.length) return next(err, true)
    forget(next)
  }), (err, isListed) => {
    if (err || !isListed) return next(err)

    checkPlayer((err, pocket) => {
      if (err) return next(err)

      // Again: a status or stop may have taken the player off the list while
      // Mojang was asked, and has told the pages then.
      inServerOrder(sid, next => findListed(sid, name, ids, (err, listed) => {
        if (err) return next(err)
        if (!listed.length) return forget(next)

        // The name they were shown with, which is no news to anyone.
        const shown = listed[0].name

        markAdmitted(sid, [{id, name: shown}])
        // With an instance, it is what the server sent at the player's join, sent
        // again as the server shuts down, and older than its last status.
        if (!isInstanceId(data.instance)) updatePlayers(sid, [joinFields(data)], err => { if (err) Logger.error(`Could not store what server ${sid} sent of ${name}:`, err) })

        async.parallel([
          next => db.sortedSetRemove(`mi:server:${sid}:players`, listed.map(player => player.member), err => {
            if (err) return next(err)
            // With the id the join and status events gave the pages.
            sendPlayerEvent(sendPlayerQuitToUsers, sid, {id: pocket ? `pocket:${trimUUID(id)}` : trimUUID(id), name: shown}, next)
          }),
          // Gone from the network, whichever proxy said so.
          async.apply(removeInstancePlayer, sid, [...new Set([...ids, ...listed.map(player => player.id)])]),
        ], next)
      }), next)
    })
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

    const gone = (members || []).map(parseMember).filter(player => forms.has(player.id))

    markAdmitted(sid, gone.filter(player => !player.id.startsWith('pocket:')))

    async.series([
      next => (gone.length ? db.sortedSetRemove(key, gone.map(player => player.member), next) : next()),
      async.apply(removeInstancePlayer, sid, [...forms]),
    ], err => {
      if (err) return next(err)

      async.each(gone, ({ id, name }, next) => sendPlayerEvent(sendPlayerQuitToUsers, sid, { id, name }, next), () => next(null, gone.length > 0))
    })
  })
}

// A server is shutting down. Its stop may name the players who were online,
// in `players`, instead of a quit for each, which many at once could not
// send. An instance sharing its server's API key with others also sends its
// `instance`. A proxy's players stop counting at once, instead of when its
// status is overdue. A backend's details go, and the proxy's players stay.
function stop (data, next) {
  inServerOrder(data.sid, next => stopServer(data, next), next)
}

function stopServer (data, next) {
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

      stopInstance(sid, instance, (err, wasInstance) => {
        if (err) return next(err)
        if (!wasInstance && !removed) return next()
        sendStatus()
      })
    })
  })
}

module.exports = {
  stop,
  list,
  getstatus,
  getUpdates,
  pings,
  plugins,
  icon,
  ping,
  status,
  backendStatus,
  join: inPlayerOrder(join),
  quit: inPlayerOrder(quit),
}
