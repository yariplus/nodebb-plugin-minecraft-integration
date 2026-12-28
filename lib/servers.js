// Servers Model

const {
  async,
  db,
  pubsub,
  winston,
} = require('./nodebb')
const Logger = require('./logger')

const {
  trimUUID,
  parseVersion,
  parseMillisecondsDuration,
  getHumanTime,
  clip,
} = require('./utils')

const {
  getUuidFromName,
  getPlayerByUuid,
} = require('./players')

const Config = require('./config')
const { inOrder } = require('./in-order')

// What one server's events change is changed one event at a time: its status,
// its players, and the reports of its proxies and backends.
const inServerOrder = (sid, task, next) => inOrder(`server:${sid}`, task, next)

function getAllServersStatus (next) {
  getServersSids((err, sids) => {
    if (err) return next(err)

    async.map(sids, (sid, next) => {
      getServerStatus(sid, (err, server) => {
        if (err) winston.error(err)
        next(null, server)
      })
    }, (err, servers) => {
      next(err, servers.filter(server => server))
    })
  })
}

// A server turned off in the ACP keeps its data, but the forum does not
// take its writes, ping it or show it in widgets.
const isServerDisabled = config => !!config && String(config.disable) === '1'

function getServersSids (next) {
  db.getSortedSetRange('mi:servers', 0, -1, next)
}

// The stored status, with what the backends behind a proxy reported.
function getServerStatus (sid, next) {
  readServerStatus(sid, (err, status) => {
    if (err) return next(err)
    addBackends(sid, status, next)
  })
}

function readServerStatus (sid, next) {
  async.parallel({
    status: async.apply(db.getObject, `mi:server:${sid}`),
    config: async.apply(db.getObject, `mi:server:${sid}:config`),
  }, (err, results) => {
    if (err) return next(err)

    let { status, config } = results

    if (!config) return next(Object.assign(new Error(`getServerStatus() No config exists for SID ${sid}`), { noServer: true }))
    // A server that has never connected, or whose status has expired, is
    // offline with nothing to show yet. That is not an error.
    status = status || {}
    // MongoDB returns the time it will be removed as well.
    delete status.expireAt

    // Parsed as arrays.
    try {
      if (status.modList && typeof status.modList === 'string' && status.modList !== 'undefined') status.modList = JSON.parse(status.modList)
      if (status.pluginList && typeof status.pluginList === 'string' && status.pluginList !== 'undefined') status.pluginList = JSON.parse(status.pluginList)
    } catch (e) {
      Logger.error(`The stored status of server ${sid} could not be read:`, e)
      return next(e)
    }

    // Placeholder values, by name.
    try {
      status.placeholders = typeof status.placeholders === 'string' ? JSON.parse(status.placeholders) : {}
    } catch (e) {
      status.placeholders = {}
    }
    if (!status.placeholders || typeof status.placeholders !== 'object') status.placeholders = {}

    // Parsed as integers.
    // Zero until the server has sent its first status.
    status.maxPlayers = parseInt(status.maxPlayers, 10) || 0
    status.onlinePlayers = parseInt(status.onlinePlayers, 10) || 0

    // Times, which Redis returns as text. Left out until the server has sent one.
    for (const field of ['timestamp', 'lastPing', 'pingedAt']) {
      if (status[field] !== undefined) status[field] = parseInt(status[field], 10) || 0
    }

    // Parsed as booleans.
    status.hasMods = !!parseInt(status.hasMods, 10)
    status.hasPlugins = !!parseInt(status.hasPlugins, 10)

    // Pings are received every second, so if 5 seconds have passed, it's down.
    const connected = Date.now() - status.lastPing < 5 * 1000

    // Otherwise the forum may have reached it with a Server List Ping, which
    // the updater sends every minute while the server is not connected.
    const answeredPing = !connected && status.source === 'ping' && Date.now() - status.pingedAt < 150 * 1000

    status.isServerOnline = connected || answeredPing
    status.source = connected ? 'plugin' : answeredPing ? 'ping' : ''
    status.fromPing = answeredPing

    // Strings
    status.sid = sid
    status.disabled = isServerDisabled(config)
    status.address = config.address
    status.version = parseVersion(status.version || 'unknown')

    // Hide plugins.
    if (parseInt(config.hidePlugins, 10)) {
      status.pluginList = []
      status.hasPlugins = false
    }

    // A ping lists a sample of the players, and gives the full count.
    if (answeredPing) {
      try {
        status.players = JSON.parse(status.players || '[]')
      } catch (e) {
        status.players = []
      }
      setProxyServers(status)
      return next(null, status)
    }

    // The players as the server last sent them, with the server each is on.
    status.playersJSON = status.players

    // Get players
    db.getSortedSetRange(`mi:server:${sid}:players`, 0, -1, (err, players) => {
      if (err || !players) {
        status.players = []
        setProxyServers(status)
        return next(null, status)
      }

      // Nobody is online on a server that is down. Its last player list
      // stays stored if it stopped without sending quit events.
      // Each is "name:id". A pocket player's id has a colon of its own.
      status.players = !status.isServerOnline ? [] : players.map(player => {
        const at = player.indexOf(':')
        return {name: player.slice(0, at), id: player.slice(at + 1)}
      })

      // The join and quit events keep the list current. The count the
      // server sends only arrives with its status, once a minute.
      status.onlinePlayers = status.players.length

      setProxyServers(status)

      next(null, status)
    })
  })
}

// For a proxy: the servers behind it, each with the number of players on it,
// in `servers`, and `isProxy`. The server each player is on, and whether the
// player is away (`afk`), come from the last status, and are kept on the
// players in `players`.
function setProxyServers (status) {
  let listed = []
  let reported = []

  try {
    listed = JSON.parse(status.serverList || '[]')
    reported = typeof status.playersJSON === 'string' ? JSON.parse(status.playersJSON) : []
  } catch (e) {}

  const serverOf = {}
  const afk = new Set()
  reported.forEach(player => {
    if (!player || !player.id) return
    if (typeof player.server === 'string') serverOf[player.id] = player.server
    if (player.afk === true) afk.add(player.id)
  })

  const counts = new Map(listed.map(name => [name, 0]))

  status.players.forEach(player => {
    player.afk = afk.has(player.id)

    const server = serverOf[player.id]
    if (!server) return
    player.server = server
    counts.set(server, (counts.get(server) || 0) + 1)
  })

  status.servers = [...counts].map(([name, players]) => ({ name, players }))
  status.isProxy = status.servers.length > 0
  delete status.serverList
  delete status.playersJSON
}

// A server behind a proxy that shares its API key sends, in a backendStatus,
// what the proxy can't know: its TPS, world, scoreboards, placeholders and
// plugins. The players, their limit, the server list, MOTD, icon and version
// stay the proxy's. Kept as a hash of instance id to
// {time, server, name, tps, gametype, map, placeholders, plugins, mods},
// server being its name on the proxy, such as lobby, or empty.
const backendsKey = sid => `mi:server:${sid}:backends`

const parseBackend = value => {
  try {
    const entry = JSON.parse(value)
    return entry && typeof entry === 'object' && typeof entry.time === 'number' ? entry : null
  } catch (e) {
    return null
  }
}

// Most networks have a few backends, the largest some dozens. A key can't
// add more than this many: each new one is refused while this many others
// have reported in the last two minutes.
const MAX_BACKENDS = 200

const isLiveBackend = (entry, now) => !!entry && now - entry.time <= INSTANCE_EXPIRY

function setBackendStatus (sid, instance, report, next) {
  const key = backendsKey(sid)
  const now = Date.now()

  db.getObject(key, (err, stored) => {
    if (err) return next(err)

    const others = Object.keys(stored || {}).filter(id => id !== instance)
    const expired = others.filter(id => !isLiveBackend(parseBackend(stored[id]), now))
    if (others.length - expired.length >= MAX_BACKENDS) return next(new Error('Too many servers send their status with this API key.'))

    db.setObjectField(key, instance, JSON.stringify({ ...report, time: now }), err => {
      if (err || !expired.length) return next(err)
      db.deleteObjectFields(key, expired, err => next(err))
    })
  })
}

// The backends heard from in the last two minutes, by server name and id.
function getBackends (sid, next) {
  db.getObject(backendsKey(sid), (err, stored) => {
    if (err) return next(err)

    const now = Date.now()
    const live = Object.keys(stored || {})
      .map(instance => ({ ...parseBackend(stored[instance]), instance }))
      .filter(entry => isLiveBackend(entry, now))

    live.sort((a, b) => (a.server || '').localeCompare(b.server || '') || (a.instance < b.instance ? -1 : 1))
    next(null, live)
  })
}

// A backend that is shutting down. Calls back with whether it was one.
function stopBackend (sid, instance, next) {
  const key = backendsKey(sid)

  db.getObjectField(key, instance, (err, value) => {
    if (err) return next(err)
    if (!value) return next(null, false)

    db.deleteObjectFields(key, [instance], err => next(err, true))
  })
}

// Shows the backends' reports in the status: each one's TPS, game type and
// world beside its server in the proxy's list, or as a server of its own
// there if the proxy lists no server of its name. Their placeholders where
// the proxy sent none of that name, and their plugins and mods with the
// proxy's. A proxy has no TPS, so the server's is the lowest of its
// backends'. A server that is offline shows none of them.
function addBackends (sid, status, next) {
  if (!status.isServerOnline || status.fromPing) {
    status.backends = []
    return next(null, status)
  }

  async.parallel({
    backends: async.apply(getBackends, sid),
    config: async.apply(getServerConfig, sid),
  }, (err, results) => {
    // The proxy's status is still worth showing.
    if (err) {
      Logger.error(`The backends of server ${sid} could not be read:`, err)
      status.backends = []
      return next(null, status)
    }

    const { backends, config } = results
    const hidePlugins = config && parseInt(config.hidePlugins, 10)

    status.backends = backends.map(({ instance, server, name, tps, gametype, map }) => ({ instance, server, name, tps, gametype, map }))
    if (!backends.length) return next(null, status)

    status.servers = status.servers || []

    backends.forEach(backend => {
      const details = { tps: backend.tps, gametype: backend.gametype, map: backend.map }
      const listed = backend.server && status.servers.find(server => server.name === backend.server)
      if (listed) return Object.assign(listed, details)
      // No count: the proxy's players name only the servers it lists.
      status.servers.push({ name: backend.server || backend.name || backend.instance, players: 0, uncounted: true, ...details })
    })
    status.isProxy = status.servers.length > 0

    const slowest = slowestOf(backends)
    if (!isTps(status.tps) && slowest) status.tps = slowest.tps

    backends.forEach(backend => {
      Object.keys(backend.placeholders || {}).forEach(name => {
        if (!Object.prototype.hasOwnProperty.call(status.placeholders, name)) status.placeholders[name] = backend.placeholders[name]
      })
    })

    if (!hidePlugins) {
      const byName = (a, b) => String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase())
      const merge = (own, field) => {
        const seen = new Set((Array.isArray(own) ? own : []).map(item => item && item.name))
        const merged = Array.isArray(own) ? [...own] : []
        backends.forEach(backend => (backend[field] || []).forEach(item => {
          if (!seen.has(item.name)) { seen.add(item.name); merged.push(item) }
        }))
        return merged.sort(byName)
      }
      status.pluginList = merge(status.pluginList, 'plugins')
      status.modList = merge(status.modList, 'mods')
      status.hasPlugins = status.pluginList.length > 0
      status.hasMods = status.modList.length > 0
    }

    next(null, status)
  })
}

// Replaces a stored hash. The fields the new one doesn't have are removed after
// it is stored. When the old one was deleted first, a page read in between
// showed the server as offline, and a server's API key was refused.
function replaceObject (key, object, next) {
  db.getObjectKeys(key, (err, before) => {
    if (err) return next(err)
    const gone = (before || []).filter(field => object[field] === undefined || object[field] === null)

    db.setObject(key, object, err => {
      if (err || !gone.length) return next(err)
      db.deleteObjectFields(key, gone, err => next(err))
    })
  })
}

function setServerStatus (sid, status, timestamp, next) {
  async.waterfall([
    async.apply(replaceObject, `mi:server:${sid}`, status),
    async.apply(db.expire, `mi:server:${sid}`, Config.getPingExpiry()),
    async.apply(db.sortedSetAdd, `mi:server:${sid}:pings`, timestamp, timestamp),
    async.apply(db.setObjectField, `mi:server:${sid}:ping:${timestamp}`, 'players', status.players || '[]'),
    next => pingTps(sid, status, (err, tps) => {
      if (err) return next(err)
      db.setObjectField(`mi:server:${sid}:ping:${timestamp}`, 'tps', tps, err => next(err))
    }),
    // The players graph reads only the count and the TPS.
    async.apply(db.setObjectField, `mi:server:${sid}:ping:${timestamp}`, 'count', pingCount(status)),
    async.apply(db.expire, `mi:server:${sid}:ping:${timestamp}`, PING_EXPIRY),
    async.apply(prunePings, sid),
  ], next)
}

const isTps = tps => parseFloat(tps) >= 0

// The backend with the lowest TPS, of those that sent one.
const slowestOf = backends => backends.filter(backend => isTps(backend.tps)).sort((a, b) => parseFloat(a.tps) - parseFloat(b.tps))[0]

// The TPS at a ping. A proxy has none, so it is the lowest of its backends',
// as the status shows. '' where nobody can tell, 0 while the server is offline.
function pingTps (sid, status, next) {
  if (isTps(status.tps)) return next(null, status.tps)
  if (status.source === 'ping') return next(null, '')
  if (!status.timestamp) return next(null, 0)

  getBackends(sid, (err, backends) => {
    if (err) return next(err)
    const slowest = slowestOf(backends)
    next(null, slowest ? slowest.tps : '')
  })
}

// A ping's TPS as a number, or null where nobody could tell.
function readTps (stored) {
  if (stored === '') return null
  const tps = parseFloat(stored) || 0
  // Remove invalid TPS values.
  return tps > 100 ? 0 : tps
}

// The players online at a ping. A Server List Ping lists only some of the
// players, so its count is the one the server gave.
function pingCount (status) {
  if (status.source === 'ping') return parseInt(status.onlinePlayers, 10) || 0

  try {
    const players = typeof status.players === 'string' ? JSON.parse(status.players) : status.players
    return Array.isArray(players) ? players.length : 0
  } catch (e) {
    return 0
  }
}

// Replaces the members of a set of players. Those who left are removed after
// the others are stored: a page read while the set was deleted first showed
// nobody online.
function replaceMembers (key, members, next) {
  db.getSortedSetRange(key, 0, -1, (err, before) => {
    if (err) return next(err)
    const online = new Set(members)
    const gone = (before || []).filter(member => !online.has(member))

    async.series([
      next => (members.length ? db.sortedSetAdd(key, members.map(() => 0), members, next) : next()),
      next => (gone.length ? db.sortedSetRemove(key, gone, next) : next()),
    ], err => next(err))
  })
}

// Called when a status event is received, before setServerStatus stores it.
// admitted: the players whose playtime is stored, as players.js admits them.
function setServerPlayers (sid, players, timestamp, next, admitted = players) {
  const key = `mi:server:${sid}:players`
  const members = [...new Set(players.map(player => `${player.name}:${player.id}`))]

  // The playtime is no reason to refuse the status.
  addPlaytime(sid, admitted, timestamp, err => {
    if (err) Logger.error(`Could not store the playtime of the players of server ${sid}:`, err)
    replaceMembers(key, members, next)
  })
}

// Stores how long each player has played, in milliseconds.
function addPlaytime (sid, players, timestamp, next) {
  const key = `mi:server:${sid}:players:playtime`

  // Uses Playtime from OnTime or another plugin. Anything but a number
  // of milliseconds is ignored.
  const timed = new Map(players.filter(player => player.playtime)
    .map(({ id, playtime }) => [id, Number(playtime)])
    .filter(([id, playtime]) => Number.isFinite(playtime) && playtime >= 0))

  // Uses in-built timekeeper.
  const untimed = [...new Set(players.filter(player => !player.playtime).map(player => player.id))]

  async.series([
    next => (timed.size ? db.sortedSetAdd(key, [...timed.values()], [...timed.keys()], next) : next()),
    next => {
      if (!untimed.length) return next()

      db.getObjectField(`mi:server:${sid}`, 'timestamp', (err, last) => {
        // The last status's minute was already counted.
        if (err || Math.floor(last / 60000) * 60000 === timestamp) return next(err)

        db.sortedSetIncrByBulk(untimed.map(id => [key, 60000, id]), next)
      })
    },
  ], err => next(err))
}

// The newest pings list who was online, and only as many as keep a reply
// to this many players in all. Each stored ping holds every player of its
// minute, so a reply of a day of pings from a busy server was tens of
// megabytes, built for anyone who asked.
const PINGS_WITH_PLAYERS = 30
const MAX_LISTED_PLAYERS = 10000

// The newest stored pings, at most amount + 1 of them, newest first:
// [{timestamp, humanTime, tps, count, players}]. players, [{id, name}], is
// given for the newest PINGS_WITH_PLAYERS pings while the reply lists at
// most MAX_LISTED_PLAYERS players; the others have only the count.
function getServerPings (sid, amount, next) {
  db.getSortedSetRevRange(`mi:server:${sid}:pings`, 0, amount, (err, stamps) => {
    if (err) return next(err)

    stamps = stamps || []
    const keys = stamps.map(stamp => `mi:server:${sid}:ping:${stamp}`)
    const newest = keys.slice(0, PINGS_WITH_PLAYERS)

    async.parallel({
      readings: async.apply(db.getObjectsFields, keys, ['tps', 'count']),
      lists: async.apply(db.getObjectsFields, newest, ['players']),
    }, (err, results) => {
      if (err) return next(err)

      const { readings, lists } = results
      // Pings stored before the count was kept are counted from their
      // players. They expire within a day.
      const uncounted = keys.slice(PINGS_WITH_PLAYERS).filter((key, i) => {
        const ping = readings[i + PINGS_WITH_PLAYERS]
        return ping && ping.tps !== null && ping.tps !== undefined && (ping.count === null || ping.count === undefined)
      })
      const legacy = next => (uncounted.length ? db.getObjectsFields(uncounted, ['players'], next) : next(null, []))

      legacy((err, legacyLists) => {
        if (err) return next(err)

        const legacyCount = {}
        uncounted.forEach((key, i) => { legacyCount[key] = pingCount({ players: legacyLists[i] && legacyLists[i].players }) })

        const parsed = []
        let listed = 0

        readings.forEach((ping, i) => {
          // A ping can have expired while its stamp is still listed.
          if (!ping || ping.tps === null || ping.tps === undefined) return

          const stamp = parseInt(stamps[i], 10)
          const result = { timestamp: stamp, humanTime: getHumanTime(stamp), tps: readTps(ping.tps), count: parseInt(ping.count, 10) || 0 }

          if (i < PINGS_WITH_PLAYERS) {
            let players = []
            try {
              const list = JSON.parse((lists[i] && lists[i].players) || '[]')
              if (Array.isArray(list)) players = list
            } catch (e) {}

            players = players.filter(player => player && typeof player === 'object').map(player => ({ id: player.id, name: player.name }))
            if (ping.count === null || ping.count === undefined) result.count = players.length

            if (listed + players.length <= MAX_LISTED_PLAYERS) {
              listed += players.length
              result.players = players
            }
          } else if (Object.prototype.hasOwnProperty.call(legacyCount, keys[i])) {
            result.count = legacyCount[keys[i]]
          }

          parsed.push(result)
        })

        next(null, parsed)
      })
    })
  })
}

// What the graphs draw since the time given, oldest first:
// [{timestamp, humanTime, count, tps}]. Only those two fields of each ping
// are read. Pings stored before the count was kept are counted from their
// players.
function getServerPingReadings (sid, since, next) {
  db.getSortedSetRangeByScore(`mi:server:${sid}:pings`, 0, -1, since, '+inf', (err, stamps) => {
    if (err) return next(err)

    stamps = stamps || []
    const keys = stamps.map(stamp => `mi:server:${sid}:ping:${stamp}`)

    db.getObjectsFields(keys, ['tps', 'count'], (err, pings) => {
      if (err) return next(err)

      const uncounted = keys.filter((key, i) => pings[i] && pings[i].tps !== null && pings[i].tps !== undefined && (pings[i].count === null || pings[i].count === undefined))

      const counted = next => uncounted.length ? db.getObjectsFields(uncounted, ['players'], next) : next(null, [])

      counted((err, legacy) => {
        if (err) return next(err)

        const legacyCount = {}
        uncounted.forEach((key, i) => {
          legacyCount[key] = pingCount({ players: legacy[i] && legacy[i].players })
        })

        const readings = []

        pings.forEach((ping, i) => {
          // An expired ping has no fields.
          if (!ping || ping.tps === null || ping.tps === undefined) return

          const timestamp = parseInt(stamps[i], 10)

          readings.push({
            timestamp,
            humanTime: getHumanTime(timestamp),
            count: Object.prototype.hasOwnProperty.call(legacyCount, keys[i]) ? legacyCount[keys[i]] : parseInt(ping.count, 10) || 0,
            tps: readTps(ping.tps),
          })
        })

        next(null, readings)
      })
    })
  })
}

function getServerPlugins (sid, next) {
  async.parallel({
    pluginList: async.apply(db.getObjectField, `mi:server:${sid}`, 'pluginList'),
    config: async.apply(db.getObject, `mi:server:${sid}:config`),
  }, (err, results) => {
    if (err) return next(err)

    let { pluginList, config } = results

    if (!config) return next(Object.assign(new Error(`getServerStatus() No config exists for SID ${sid}`), { noServer: true }))

    // The server is set to hide its plugins.
    if (parseInt(config.hidePlugins, 10)) return next(null, [])

    if (!pluginList) return next(new Error(`getServerStatus() No plugins exist for SID ${sid} named ${config.name}`))

    if (typeof pluginList === 'string') {
      try {
        pluginList = JSON.parse(pluginList)
      } catch (err) {
        Logger.error(`The stored plugin list of server ${sid} could not be read:`, err)
        pluginList = []
      }
    }

    next(null, pluginList)
  })
}

function getServerIcon (sid, next) {
  db.getObjectField(`mi:server:${sid}`, 'icon', (err, icon) => {
    if (err || !icon) return next(err)

    // A status may have sent something other than text.
    icon = String(icon).replace('data:image/png;base64,', '')

    next(null, icon)
  })
}

// The proxies of one network can share a server's API key. Each sends its
// status with an `instance` id, and the forum shows the players of every
// instance heard from recently, instead of only those of whichever reported
// last. Kept as a hash of instance id to
// {time, players, servers, maxPlayers, info, plugins, mods}.
const instancesKey = sid => `mi:server:${sid}:instances`

// A status comes each minute. An instance that missed two is gone. One that
// stops says so, and is gone at once.
const INSTANCE_EXPIRY = 2 * 60 * 1000

const isInstanceId = id => typeof id === 'string' && /^(?!_(?:id|key)$)[A-Za-z0-9_.:-]{1,64}$/.test(id)

// A network has a few proxies. A key can't add more than this many: each new
// one is refused while this many others have reported in the last two
// minutes. Their players together are at most MAX_NETWORK_PLAYERS.
const MAX_INSTANCES = 50
const MAX_NETWORK_PLAYERS = 20000

const parseInstance = value => {
  try {
    const entry = JSON.parse(value)
    return entry && Array.isArray(entry.players) ? entry : null
  } catch (e) {
    return null
  }
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

// Each item once, by key, the first seen kept.
const unique = (lists, keyOf) => {
  const merged = new Map()
  lists.forEach(list => (Array.isArray(list) ? list : []).forEach(item => {
    const key = keyOf(item)
    if (key && !merged.has(key)) merged.set(key, item)
  }))
  return [...merged.values()]
}

// What the forum shows for a server from its instances' stored reports:
// {players, servers, maxPlayers, info, plugins, mods, expired}. first, if
// given, is the instance whose details of a player are kept. Everything else
// is the same whichever instance reported last, so that nothing alternates
// from minute to minute when the proxies differ.
function combineInstances (stored, now, first) {
  const live = []
  const expired = []

  Object.keys(stored || {}).forEach(id => {
    const entry = parseInstance(stored[id])
    if (!entry || !(now - entry.time <= INSTANCE_EXPIRY)) return expired.push(id)
    live.push({ id, ...entry })
  })

  live.sort(byId)

  const reporter = live.find(entry => entry.id === first)
  const playerLists = (reporter ? [reporter, ...live.filter(entry => entry !== reporter)] : live).map(entry => entry.players)

  // MOTD, icon, version, etc. come from one instance: the first by id that sent them.
  const primary = live.find(entry => entry.info && typeof entry.info === 'object')

  return {
    players: unique(playerLists, player => player && (player.id || player.name)).slice(0, MAX_NETWORK_PLAYERS),
    servers: unique(live.map(entry => entry.servers), name => (typeof name === 'string' ? name : null)),
    // Each proxy lets in its own players, so the network holds the sum.
    maxPlayers: live.reduce((sum, entry) => sum + Math.max(0, parseInt(entry.maxPlayers, 10) || 0), 0),
    info: primary ? primary.info : null,
    plugins: unique(live.map(entry => entry.plugins), plugin => plugin && plugin.name),
    mods: unique(live.map(entry => entry.mods), mod => mod && mod.name),
    expired,
  }
}

// Stores what one instance reported, and calls back with what the forum
// shows for the server: see combineInstances. report is
// {players, servers, maxPlayers, info, plugins, mods}, info holding the
// status's other fields, such as the MOTD and icon.
function mergeInstanceStatus (sid, instance, report, next) {
  const key = instancesKey(sid)
  const now = Date.now()
  const entry = { ...report, time: now, maxPlayers: Math.max(0, parseInt(report.maxPlayers, 10) || 0) }

  db.getObject(key, (err, before) => {
    if (err) return next(err)

    const others = Object.keys(before || {}).filter(id => {
      const other = id !== instance && parseInstance(before[id])
      return other && now - other.time <= INSTANCE_EXPIRY
    })
    if (others.length >= MAX_INSTANCES) return next(new Error('Too many proxies send their status with this API key.'))

    db.setObjectField(key, instance, JSON.stringify(entry), err => {
      if (err) return next(err)

      db.getObject(key, (err, stored) => {
        if (err) return next(err)

        const combined = combineInstances(stored, now, instance)
        if (combined.expired.length) db.deleteObjectFields(key, combined.expired)

        next(null, combined)
      })
    })
  })
}

// An instance that is shutting down. Its players and limit stop counting at
// once, and the server's players are those of the instances left. With none
// left the server is offline at once, not once its pings are overdue. Calls
// back with whether it was one of the server's instances: if it wasn't, its
// stop says nothing about the players, which are another's.
function stopInstance (sid, instance, next) {
  const key = instancesKey(sid)

  db.getObjectField(key, instance, (err, value) => {
    if (err) return next(err)
    if (!value) return next(null, false)

    db.deleteObjectFields(key, [instance], err => {
      if (err) return next(err)

      db.getObject(key, (err, stored) => {
        if (err) return next(err)

        const combined = combineInstances(stored, Date.now())
        if (combined.expired.length) db.deleteObjectFields(key, combined.expired)

        const changes = { players: JSON.stringify(combined.players), maxPlayers: combined.maxPlayers, serverList: JSON.stringify(combined.servers) }
        if (Object.keys(stored || {}).length === combined.expired.length) changes.lastPing = 0

        async.series([
          async.apply(replaceMembers, `mi:server:${sid}:players`, combined.players.map(player => `${player.name}:${player.id}`)),
          async.apply(db.setObject, `mi:server:${sid}`, changes),
        ], err => next(err, true))
      })
    })
  })
}

// A player who joined an instance is one of its players until its next status.
function addInstancePlayer (sid, instance, player, next) {
  const key = instancesKey(sid)

  db.getObjectField(key, instance, (err, value) => {
    if (err) return next(err)

    const entry = parseInstance(value)
    if (!entry || entry.players.length >= MAX_NETWORK_PLAYERS || entry.players.some(p => p && p.id === player.id)) return next()

    entry.players.push(player)
    db.setObjectField(key, instance, JSON.stringify(entry), next)
  })
}

// A player who quit is no longer one of any instance's players, whichever
// instance reported the quit. ids are the forms the player might be stored as.
function removeInstancePlayer (sid, ids, next) {
  const key = instancesKey(sid)

  db.getObject(key, (err, stored) => {
    if (err) return next(err)

    const changed = {}
    Object.keys(stored || {}).forEach(instance => {
      const entry = parseInstance(stored[instance])
      if (!entry) return

      const players = entry.players.filter(player => !(player && ids.includes(player.id)))
      if (players.length !== entry.players.length) changed[instance] = JSON.stringify({ ...entry, players })
    })

    if (!Object.keys(changed).length) return next()
    db.setObject(key, changed, next)
  })
}

function setServerPing (sid, timestamp, next) {
  db.setObjectField(`mi:server:${sid}`, 'lastPing', timestamp, next)
}

// The per-minute pings are kept for a day, the longest range a graph shows
// and the most the pings API returns.
const PING_RETENTION = 24 * 60 * 60 * 1000

// Seconds before a ping's hash expires on its own, in case it is never
// pruned, such as when its server stops sending statuses.
const PING_EXPIRY = PING_RETENTION / 1000 + 60 * 60

// Removes the pings older than the retention, with their hashes. At most
// this many each time, as the database can't take any number in one call.
const PRUNE_BATCH = 5000

function prunePings (sid, next) {
  const key = `mi:server:${sid}:pings`
  const cutoff = Date.now() - PING_RETENTION

  db.getSortedSetRangeByScore(key, 0, PRUNE_BATCH, '-inf', cutoff, (err, stamps) => {
    if (err) return next(err)
    if (!stamps || !stamps.length) return next()

    async.series([
      async.apply(db.deleteAll, stamps.map(stamp => `mi:server:${sid}:ping:${stamp}`)),
      async.apply(db.sortedSetRemove, key, stamps),
    ], err => next(err))
  })
}

// How long the forum takes to reach a server, measured each minute with a
// Server List Ping. Kept for a day, the longest range a graph shows.
const LATENCY_RETENTION = 24 * 60 * 60 * 1000

function addServerLatency (sid, timestamp, latency, next) {
  const key = `mi:server:${sid}:latencies`

  async.series([
    async.apply(db.sortedSetAdd, key, timestamp, `${timestamp}:${Math.max(0, Math.round(latency))}`),
    async.apply(db.sortedSetsRemoveRangeByScore, [key], '-inf', Date.now() - LATENCY_RETENTION),
  ], err => next && next(err))
}

// [{timestamp, latency, humanTime}] since the time given, oldest first.
function getServerLatencies (sid, since, next) {
  db.getSortedSetRangeByScore(`mi:server:${sid}:latencies`, 0, -1, since, '+inf', (err, entries) => {
    if (err) return next(err)

    next(null, (entries || []).map(entry => {
      const [timestamp, latency] = String(entry).split(':').map(n => parseInt(n, 10))
      return { timestamp, latency, humanTime: getHumanTime(timestamp) }
    }).filter(entry => isFinite(entry.timestamp) && isFinite(entry.latency)))
  })
}

// Every key of a server: its status, config, pings, players, chat,
// scoreboards, ranks, votes and the rest, all named mi:server:<sid>:...
function getServerKeys (sid, next) {
  db.scan({ match: `mi:server:${sid}:*` }, (err, keys) => next(err, err ? null : [`mi:server:${sid}`, ...(keys || [])]))
}

const DELETE_BATCH = 500

function deleteKeys (keys, next) {
  const batches = []
  for (let i = 0; i < keys.length; i += DELETE_BATCH) batches.push(keys.slice(i, i + DELETE_BATCH))

  async.eachSeries(batches, (batch, next) => db.deleteAll(batch, err => next(err)), next)
}

// Removes a server and all its data, so a server added later with the same
// id starts clean.
//
// The server may still be sending: what it had sent before its key was gone
// can be stored during the deletion, and is removed a little later.
const LATE_DATA = 10 * 1000

function deleteServer (data, next) {
  if (!data || !(parseInt(data.sid, 10) > -1)) return next(new Error('Invalid data sent to deleteServer()'))

  const sid = parseInt(data.sid, 10)

  winston.warn(`DELETING MINECRAFT SERVER SID:${sid}`)

  const deleteData = next => getServerKeys(sid, (err, keys) => (err ? next(err) : deleteKeys(keys, next)))
  const deleteLateData = () => getServerConfig(sid, (err, config) => {
    if (err || config) return
    deleteData(err => { if (err) Logger.error(`Could not remove the last data of server ${sid}:`, err) })
  })

  inServerOrder(sid, next => async.waterfall([
    // Listed no more first, so nothing shows it while its data goes.
    // As text: the database takes a 0 for no member at all.
    next => db.sortedSetRemove('mi:servers', String(sid), err => next(err)),
    next => db.sortedSetsRemoveRangeByScore(['mi:servers:slugs'], sid, sid, err => next(err)),
    deleteData,
  ], next), err => {
    if (err) return next(err)
    setTimeout(deleteLateData, LATE_DATA).unref()
    next()
  })
}

function getServersConfig (_sids, next) {
  if (typeof _sids === 'function') {
    next = _sids
    _sids = []
  }

  const wantAll = !_sids.length

  async.waterfall([
    (next) => {
      if (_sids.length) {
        next(null, _sids)
      } else {
        getServersSids(next)
      }
    },
    (sids, next) => {
      _sids = sids
      db.getObjects(sids.map(sid => `mi:server:${sid}:config`), next)
    },
    (configs, next) => {
      // A server id without a stored config gives null here.
      _sids.forEach((sid, i) => {
        if (configs[i]) configs[i].sid = sid
      })
      // A list of every server leaves out the ones without a config. A list
      // for given ids keeps its order, so the caller can match them up.
      next(null, wantAll ? configs.filter(Boolean) : configs)
    },
  ], next)
}

function getServerConfig (sid, next) {
  getServersConfig([sid], (err, configs) => next(err, err ? null : configs[0] || null))
}

// The servers' API keys, by the SHA-256 of the key, kept by each process so
// that a write (a ping comes every second) does not read every server's
// config. An entry is checked against the server's config before it is
// used, and the index is read again when a key is not in it, at most every
// KEY_INDEX_REFRESH, so that made-up keys can't make every request read all
// configs.
const KEY_INDEX_REFRESH = 5 * 1000
const crypto = require('crypto')
let keyIndex = new Map()
let keyIndexReadAt = 0
// The lookups waiting for the index while it is read, or null.
let keyIndexWaiting = null

const hashKey = key => crypto.createHash('sha256').update(String(key)).digest()

// Compares in constant time. The hashes have the same length whatever the keys.
const sameKey = (a, b) => crypto.timingSafeEqual(hashKey(a), hashKey(b))

function invalidKey () {
  const err = new Error('Invalid API Key')
  err.invalidKey = true
  return err
}

// Once a server is saved its key may be new, which must work at once in every
// process of the forum, also after a wrong key was just looked up.
const CONFIGS_CHANGED = 'mi:server-configs-changed'
pubsub.on(CONFIGS_CHANGED, () => { keyIndexReadAt = 0 })

function serverConfigsChanged () {
  keyIndexReadAt = 0
  pubsub.publish(CONFIGS_CHANGED, {})
}

// The key of a server that is disabled in the ACP.
const disabledKey = () => Object.assign(invalidKey(), { disabledServer: true })

// Calls back with the id of the server the API key belongs to. An error
// with invalidKey set if it belongs to none, and also with disabledServer if
// the server is disabled.
function getSidUsingAPIKey (key, next) {
  if (typeof key !== 'string' || !key) return next(invalidKey())

  const hash = hashKey(key).toString('hex')
  const sid = keyIndex.get(hash)

  if (sid === undefined) return readKeyIndex(key, next)

  getServerConfig(sid, (err, config) => {
    if (err) return next(err)
    if (config && config.APIKey && sameKey(config.APIKey, key)) return isServerDisabled(config) ? next(disabledKey()) : next(null, sid)

    // The key was changed, or the server deleted.
    keyIndex.delete(hash)
    readKeyIndex(key, next)
  })
}

function readKeyIndex (key, next) {
  // A server's first requests after a restart of the forum come together.
  if (keyIndexWaiting) return keyIndexWaiting.push({ key, next })
  if (Date.now() - keyIndexReadAt < KEY_INDEX_REFRESH) return next(invalidKey())

  keyIndexWaiting = [{ key, next }]

  getServersConfig((err, configs) => {
    const waiting = keyIndexWaiting
    keyIndexWaiting = null

    if (err) return waiting.forEach(({ next }) => next(err))

    keyIndexReadAt = Date.now()
    keyIndex = new Map()
    const enabled = new Set()

    configs.forEach(config => {
      if (!config.APIKey) return

      const hash = hashKey(config.APIKey).toString('hex')
      if (keyIndex.has(hash) && isServerDisabled(config)) return
      if (enabled.has(hash)) return
      keyIndex.set(hash, config.sid)
      if (!isServerDisabled(config)) enabled.add(hash)
    })

    waiting.forEach(({ key, next }) => {
      const hash = hashKey(key).toString('hex')
      if (!enabled.has(hash)) return next(keyIndex.has(hash) ? disabledKey() : invalidKey())
      next(null, keyIndex.get(hash))
    })
  })
}

// For tests: forget the index, so that the next lookup reads it again.
function resetKeyIndex () {
  keyIndex = new Map()
  keyIndexReadAt = 0
  keyIndexWaiting = null
}

function setSidAPIKey (sid) {
  db.setObjectField(`mi:server:${sid}`, '')
}

function getPlaytimes (options, next) {
  db.getSortedSetRangeWithScores('yuuid:playtime', 0, -1, (err, data) => {
    next(err, data)
  })
}

function getTopPlayersByPlaytimes (sid, amount, next) {
  let key = `mi:server:${sid}:players:playtime`

  // Value is UUID, Score is milliseconds playtime.
  db.getSortedSetRevRangeByScoreWithScores(key, 0, amount, '+inf', 0, (err, players) => {
    if (err) return next(err)

    async.map(players, (player, next) => {
      getPlayerByUuid(player.value, (err, profile) => {
        if (err) return next(err)

        next(null, {
          id: player.value,
          score: player.score,
          name: profile.name,
          scoreHuman: parseMillisecondsDuration(player.score)
        })
      })
    }, next)
  })
}

function isValidSlug (sid, slug, next) {
  if (slug && slug.length) {
    if (slug.length < 4) return next(new Error('Slug length must be at least 4 characters.'))

    getSidFromSlug(slug, (err, _sid) => {
      if (err) return next(err)
      // Server 0 can own a slug too.
      if (_sid !== null && _sid !== undefined && String(_sid) !== String(sid)) return next(new Error('Slug already used.'))

      next()
    })
  } else {
    next()
  }
}

// A server has at most one slug. Its old one is released, and an empty one
// leaves it with none.
function setSlug (sid, slug, next) {
  async.series([
    async.apply(db.sortedSetsRemoveRangeByScore, ['mi:servers:slugs'], sid, sid),
    next => slug ? db.sortedSetAdd('mi:servers:slugs', sid, slug, next) : next(),
  ], err => next(err))
}

function getSlug (sid, next) {
  db.getSortedSetRangeByScore(`mi:servers:slugs`, 0, -1, sid, sid, (err, slugs) => {
    next(err, slugs && slugs.length ? slugs[0] : '')
  })
}

function getSidFromSlug (slug, next) {
  // Older versions took any characters, but PostgreSQL has never taken this one.
  if (String(slug).includes('\u0000')) return next(null, null)
  db.sortedSetScore(`mi:servers:slugs`, slug, next)
}

function getServerConfigFromSlug (slug, next) {
  getSidFromSlug(slug, (err, sid) => {
    if (err) return next(err)
    getServerConfig(sid, next)
  })
}

function getServerStatusFromSlug (slug, next) {
  getSidFromSlug(slug, (err, sid) => {
    if (err) return next(err)
    getServerStatus(sid, next)
  })
}

// Objective names are part of database keys. Minecraft's own are letters,
// digits and _ - . +; plugins may use others and spaces, but not colons.
const isObjectiveName = name => typeof name === 'string' && name === clip(name, 64).trim() && /^[^:\u0000-\u001f\u007f]+$/.test(name)

// Each objective's latest entries are kept in a hash,
// mi:server:<sid>:objective:<name>, and its name in the sorted set
// mi:server:<sid>:objectives, scored by when it was last sent. An objective
// not sent for the ping expiry is removed.
function setScoreboard (sid, objectives, timestamp, next) {
  const expiry = Config.getPingExpiry()
  const listKey = `mi:server:${sid}:objectives`

  objectives = (Array.isArray(objectives) ? objectives : []).filter(objective => objective && typeof objective === 'object' && isObjectiveName(objective.name))

  async.each(objectives, (objective, next) => {
    const { name } = objective
    const displayname = typeof objective.displayname === 'string' ? objective.displayname : name

    const entries = (Array.isArray(objective.entries) ? objective.entries : [])
      .filter(entry => entry && typeof entry === 'object')
      .map(entry => ({ ...entry, id: typeof entry.id === 'string' ? trimUUID(entry.id) : entry.id }))

    async.series([
      async.apply(db.sortedSetAdd, listKey, Date.now(), name),
      async.apply(db.setObject, `mi:server:${sid}:objective:${name}`, { name, displayname, entriesJSON: JSON.stringify(entries) }),
      // Only hashes: on MongoDB, expiring a sorted set stamps one member.
      async.apply(db.expire, `mi:server:${sid}:objective:${name}`, expiry),
    ], err => next(err))
  }, err => {
    if (err) return next(err)

    db.sortedSetsRemoveRangeByScore([listKey], '-inf', Date.now() - expiry * 1000, err => next(err))
  })
}

// Takes a player who was deleted in the ACP off the lists of play times and
// scores. One who is online is back with the next status.
async function forgetPlayer (id) {
  const ids = [id, `pocket:${id}`]

  for (const sid of await db.getSortedSetRange('mi:servers', 0, -1)) {
    await db.sortedSetRemove(`mi:server:${sid}:players:playtime`, ids)

    for (const name of await db.getSortedSetRange(`mi:server:${sid}:objectives`, 0, -1)) {
      const key = `mi:server:${sid}:objective:${name}`
      const entriesJSON = await db.getObjectField(key, 'entriesJSON')
      if (!entriesJSON || !entriesJSON.includes(id)) continue

      const entries = JSON.parse(entriesJSON).filter(entry => !ids.includes(entry.id))
      await db.setObjectField(key, 'entriesJSON', JSON.stringify(entries))
    }
  }
}

function getScoreboards (sid, objective, amount, next) {
  if (!isObjectiveName(objective)) return next(new Error(`Objective ${objective} not found.`))

  db.getObjectField(`mi:server:${sid}:objective:${objective}`, 'entriesJSON', (err, entriesJSON) => {
    if (err) return next(err)
    if (!entriesJSON) return next(new Error(`Objective ${objective} not found.`))

    let entries
    try {
      entries = JSON.parse(entriesJSON)
    } catch (e) {
      return next(new Error(`Objective ${objective} not found.`))
    }

    entries = entries.sort((a,b) => a.score > b.score ? -1 : 1).slice(0, amount)

    next(null, entries)
  })
}

// Data that older versions stored and nothing reads, removed once: pings
// older than they are kept, which pruning used to leave behind, and every
// per-minute scoreboard snapshot. Runs in the background.
const CLEANUP_KEY = 'mi:cleanup'
const CLEANUP_VERSION = 1

// A server without a config has been deleted: older versions left the id of
// server 0 in the list.
function removeDeletedServers (next) {
  async.waterfall([
    getServersSids,
    (sids, next) => db.getObjects(sids.map(sid => `mi:server:${sid}:config`), (err, configs) => next(err, err ? null : sids.filter((sid, i) => !configs[i]))),
    (gone, next) => (gone.length ? db.sortedSetRemove('mi:servers', gone.map(String), err => next(err)) : next()),
  ], err => next(err))
}

function removeStaleData (next) {
  next = next || (() => {})

  removeDeletedServers(err => (err ? next(err) : removeOldRecords(next)))
}

function removeOldRecords (next) {
  db.getObjectField(CLEANUP_KEY, 'storage', (err, done) => {
    if (err) return next(err)
    if (parseInt(done, 10) >= CLEANUP_VERSION) return next(null, 0)

    const cutoff = Date.now() - PING_RETENTION
    let removed = 0

    async.waterfall([
      next => db.scan({ match: 'mi:server:*:ping:*' }, next),
      (keys, next) => {
        const old = (keys || []).filter(key => {
          const stamp = parseInt(key.slice(key.lastIndexOf(':') + 1), 10)
          return /^mi:server:\d+:ping:\d+$/.test(key) && stamp < cutoff
        })
        removed += old.length
        deleteKeys(old, next)
      },
      next => db.scan({ match: 'mi:server:*:objective:*:timestamp*' }, next),
      (keys, next) => {
        const snapshots = (keys || []).filter(key => /^mi:server:\d+:objective:.+:timestamp(s|:\d+)$/.test(key))
        removed += snapshots.length
        deleteKeys(snapshots, next)
      },
      next => db.setObjectField(CLEANUP_KEY, 'storage', CLEANUP_VERSION, err => next(err)),
    ], err => {
      if (err) return next(err)
      if (removed) Logger.info(`Removed ${removed} stale ping and scoreboard records.`)
      next(null, removed)
    })
  })
}

// The avatar source set on a server, or null for the forum's own.
function getServerAvatarSource (sid, next) {
  getServerConfig(sid, (err, config) => {
    if (err || !config) return next(err || new Error('No such server.'))

    next(null, config.avatarCDN && Object.prototype.hasOwnProperty.call(Config.cdns, config.avatarCDN) ? config.avatarCDN : null)
  })
}

module.exports = {
  replaceObject,
  inServerOrder,
  forgetPlayer,
  getServerAvatarSource,
  getAllServersStatus,
  getServersSids,
  getServerStatus,
  setServerStatus,
  setServerPlayers,
  isInstanceId,
  mergeInstanceStatus,
  stopInstance,
  setBackendStatus,
  stopBackend,
  getBackends,
  MAX_BACKENDS,
  MAX_INSTANCES,
  addInstancePlayer,
  removeInstancePlayer,
  getServerPings,
  getServerPingReadings,
  addServerLatency,
  getServerLatencies,
  getServerPlugins,
  getServerIcon,
  setServerPing,
  prunePings,
  deleteServer,
  getServersConfig,
  getServerConfig,
  isServerDisabled,
  getSidUsingAPIKey,
  resetKeyIndex,
  serverConfigsChanged,
  setSidAPIKey,
  getPlaytimes,
  getTopPlayersByPlaytimes,
  isValidSlug,
  setSlug,
  getSlug,
  getSidFromSlug,
  getServerConfigFromSlug,
  getServerStatusFromSlug,
  setScoreboard,
  getScoreboards,
  isObjectiveName,
  removeStaleData,
  PING_RETENTION,
}
