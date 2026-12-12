const Config = require('../config')

const { sendStatusToUsers, sendPlayerJoinToUsers, sendPlayerQuitToUsers } = require('../sockets')
const { trimUUID, parseVersion, getName } = require('../utils')
const { async, db } = require('../nodebb')

const { storePocketAvatar } = require('../avatars')

const {
  getAllServersStatus,
  getServerStatus,
  getServerPings,
  getServerPlugins,
  setServerStatus,
  setScoreboard,
  setServerTimestamp,
  setServerPlayers,
  setServerPing,
} = require('../servers')

const {
  getUuidFromName,
} = require('../players')

// TEMP
const { getUser } = require('../users')

function sortLex (a, b) {
  return a.name.toLowerCase() > b.name.toLowerCase() ? 1 : -1
}

function list (req, res) {
  getAllServersStatus((err, servers) => {
    res.render('mi/data', {data: servers})
  })
}

function getstatus (req, res) {
  let sid = parseInt(req.params.sid, 10)
  if (sid === NaN) return res.redirect('/')

  getServerStatus(sid, (err, server) => {
    res.render('mi/data', {data: server})
  })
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

function icon (req, res) {
  let sid = parseInt(req.params.sid, 10)
  if (sid === NaN) return res.redirect('/')

  getServerIcon(sid, (err, base) => {
    res.render('mi/data', {data: base})
  })
}

// Server will send one ping a second.
function ping (data, next) {
  let { sid, timestamp } = data

  setServerPing(sid, timestamp, next)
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
  } = data

  let playersJSON, pluginsJSON, modsJSON, lastPing = timestamp

  // Set timestamp to floored minute.
  timestamp = Math.floor((timestamp ? timestamp : Date.now()) / 60000) * 60000

  // Trim UUIDs to Mojang format. Set pocket skins.
  players.filter(player => player.id).forEach(player => {
    player.id = trimUUID(player.id)
    if (pocket) {
      player.id = 'pocket:' + player.id
      if (player.skin) storePocketAvatar(player.name, player.skin)
    }
  })

  // Set arrays.
  if (!Array.isArray(players)) players = []
  if (!Array.isArray(plugins)) plugins = []
  if (!Array.isArray(mods)) mods = []
  if (!Array.isArray(objectives)) objectives = []

  // Sort arrays.
  players = players.sort(sortLex)
  plugins = plugins.sort(sortLex)
  mods = mods.sort(sortLex)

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
  }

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
  } = data

  // Required fields.
  if (!(sid && id && name && displayName)) {
    next(new Error('Invalid data sent to eventPlayerJoin()'))
    console.dir(data) // TODO
    return
  }

  // Check for proper uuid.
  getUuidFromName(name, (err, _id) => {
    // Exit if using an offline name and the server is not pocket.
    if ((err || _id !== id) && !pocket) return next(err || new Error('Offline servers not supported.'))

    if (pocket) {
      // Store uuid in the cache.
      db.set(`mi:name:pocket:${name}`, uuid)
      db.expire(`mi:name:pocket:${name}`, Config.getPlayerExpiry())
    }

    // Set lists.
    async.parallel([
      async.apply(db.sortedSetAdd, `mi:server:${sid}:players`, 0, `${name}:${id}`),
      async.apply(db.setObject, `yuuid:${id}`, {id, name, displayName, prefix, suffix, primaryGroup, playtime}),
      async.apply(sendPlayerJoinToUsers, {sid, player: {id, name}})
    ], next)
  })
}

function quit (data, next) {
  const {
    sid,
    id,
    name,
  } = data

  getUuidFromName(name, (err, _id) => {
    if (err || _id !== id) return next(err || new Error('Offline servers not currently supported.'))

    async.parallel([
      async.apply(db.sortedSetRemove, `mi:server:${sid}:players`, `${name}:${id}`),
      async.apply(sendPlayerQuitToUsers, {sid, player: {id, name}})
    ], next)
  })
}

function scoreboards (data, next) {
  
}

module.exports = {
  list,
  getstatus,
  pings,
  plugins,
  icon,
  ping,
  status,
  join,
  quit,
  scoreboards,
}
