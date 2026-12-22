// Loads the plugin's modules with NodeBB stubbed out, over an in-memory
// database, so they can be tested without a forum.
//
//   const h = require('./helpers/harness')()
//   const Servers = h.load('lib/servers')
//
// `node --test` runs each test file in its own process, so each file gets a
// fresh database and fresh copies of the modules. Stubs a file changes (such
// as h.stubs['./src/user']) must be set before it loads the modules that use
// them.

const path = require('path')

const PLUGIN_DIR = path.join(__dirname, '../..')

module.exports = function (options = {}) {
  const store = new Map()
  const logs = []
  const emitted = []
  const settings = {}

  const zset = k => { if (!store.has(k)) store.set(k, new Map()); return store.get(k) }
  const sortedEntries = k => [...zset(k).entries()].sort((x, y) => x[1] - y[1])
  const inRange = (min, max) => e => (min === '-inf' || e[1] >= min) && (max === '+inf' || e[1] <= max)
  // As NodeBB's ranges: start and stop are indexes, both included, and a
  // negative one counts from the end. ByScore ranges take a start and a
  // count, -1 for all.
  const range = (list, start, stop) => {
    const from = start < 0 ? Math.max(list.length + start, 0) : start
    const to = stop < 0 ? list.length + stop : stop
    return list.slice(from, to + 1)
  }
  const page = (list, start, count) => list.slice(start, count < 0 ? undefined : start + count)
  const done = (next, v) => setImmediate(() => next && (v === undefined ? next(null) : next(null, v)))

  // The callback forms of the database calls the plugin makes.
  const db = {
    store,
    get: (k, n) => done(n, store.has(k) ? store.get(k) : null),
    set: (k, v, n) => { store.set(k, v); done(n) },
    delete: (k, n) => { store.delete(k); done(n) },
    deleteAll: (ks, n) => { ks.forEach(k => store.delete(k)); done(n) },
    rename: (from, to, n) => { if (store.has(from)) { store.set(to, store.get(from)); store.delete(from) } done(n) },
    expire: (k, t, n) => done(n),
    // The harness keeps lists as arrays.
    type: (k, n) => {
      const value = store.get(k)
      if (!store.has(k)) return done(n, null)
      done(n, typeof value === 'string' ? 'string' : Array.isArray(value) ? 'list' : value instanceof Map ? 'zset' : value instanceof Set ? 'set' : 'hash')
    },
    // The keys that match a glob with * in it, as NodeBB's scan.
    scan: (params, n) => {
      const pattern = new RegExp('^' + params.match.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$')
      done(n, [...store.keys()].filter(k => pattern.test(k) && !(store.get(k) instanceof Map && !store.get(k).size)))
    },
    exists: (k, n) => done(n, Array.isArray(k) ? k.map(x => store.has(x)) : store.has(k)),

    getObject: (k, n) => done(n, store.has(k) ? { ...store.get(k) } : null),
    getObjectKeys: (k, n) => done(n, store.has(k) ? Object.keys(store.get(k)) : []),
    getObjects: (ks, n) => done(n, ks.map(k => store.has(k) ? { ...store.get(k) } : null)),
    getObjectField: (k, f, n) => done(n, store.has(k) ? store.get(k)[f] : null),
    getObjectFields: (k, fs, n) => done(n, Object.fromEntries(fs.map(f => [f, (store.get(k) || {})[f] ?? null]))),
    getObjectsFields: (ks, fs, n) => done(n, ks.map(k => {
      const o = store.get(k) || {}
      return Object.fromEntries(fs.map(f => [f, o[f] === undefined ? null : o[f]]))
    })),
    setObject: (k, o, n) => {
      // Redis and PostgreSQL call the object's own methods.
      if (!Object.getPrototypeOf(o)) return setImmediate(() => { if (n) n(new TypeError('Cannot convert object to primitive value')) })
      store.set(k, { ...(store.get(k) || {}), ...o })
      done(n)
    },
    setObjectBulk: (data, n) => { data.forEach(([k, o]) => store.set(k, { ...(store.get(k) || {}), ...o })); done(n) },
    setObjectField: (k, f, v, n) => { const o = store.get(k) || {}; o[f] = v; store.set(k, o); done(n) },
    deleteObjectField: (k, f, n) => { const o = store.get(k); if (o) delete o[f]; done(n) },
    deleteObjectFields: (k, fs, n) => { const o = store.get(k); if (o) fs.forEach(f => delete o[f]); done(n) },
    incrObjectField: (k, f, n) => db.incrObjectFieldBy(k, f, 1, n),
    incrObjectFieldBy: (k, f, by, n) => { const o = store.get(k) || {}; o[f] = (parseInt(o[f], 10) || 0) + by; store.set(k, o); done(n, o[f]) },

    sortedSetAdd: (k, s, v, n) => {
      const z = zset(k)
      if (Array.isArray(v)) v.forEach((x, i) => z.set(String(x), s[i])); else z.set(String(v), s)
      done(n)
    },
    sortedSetIncrByBulk: (data, n) => { data.forEach(([k, by, v]) => zset(k).set(String(v), (zset(k).get(String(v)) || 0) + by)); done(n) },
    // NodeBB takes a 0 for no member at all.
    sortedSetRemove: (k, v, n) => { [].concat(v || []).forEach(x => zset(k).delete(String(x))); done(n) },
    sortedSetsRemove: (ks, v, n) => { ks.forEach(k => zset(k).delete(String(v))); done(n) },
    sortedSetsRemoveRangeByScore: (ks, min, max, n) => {
      ks.forEach(k => sortedEntries(k).filter(inRange(min, max)).forEach(e => zset(k).delete(e[0])))
      done(n)
    },
    sortedSetScore: (k, v, n) => done(n, zset(k).has(String(v)) ? zset(k).get(String(v)) : null),
    sortedSetScores: (k, vs, n) => done(n, vs.map(v => zset(k).has(String(v)) ? zset(k).get(String(v)) : null)),
    sortedSetCard: (k, n) => done(n, zset(k).size),
    isSortedSetMember: (k, v, n) => done(n, zset(k).has(String(v))),
    getSortedSetsMembers: (ks, n) => done(n, ks.map(k => sortedEntries(k).map(e => e[0]))),
    getSortedSetRange: (k, a, b, n) => done(n, range(sortedEntries(k).map(e => e[0]), a, b)),
    getSortedSetRangeWithScores: (k, a, b, n) => done(n, range(sortedEntries(k), a, b).map(([value, score]) => ({ value, score }))),
    getSortedSetRevRange: (k, a, b, n) => done(n, range(sortedEntries(k).reverse().map(e => e[0]), a, b)),
    getSortedSetRangeByScore: (k, a, b, min, max, n) => done(n, page(sortedEntries(k).filter(inRange(min, max)).map(e => e[0]), a, b)),
    getSortedSetRevRangeByScore: (k, a, b, max, min, n) => done(n, page(sortedEntries(k).filter(inRange(min, max)).reverse().map(e => e[0]), a, b)),
    getSortedSetRevRangeByScoreWithScores: (k, a, b, max, min, n) => done(n, page(sortedEntries(k).filter(inRange(min, max)).reverse().map(([value, score]) => ({ value, score })), a, b)),

    setAdd: (k, v, n) => { if (!store.has(k)) store.set(k, new Set()); store.get(k).add(String(v)); done(n) },
    setRemove: (k, v, n) => { [].concat(k).forEach(k => { if (store.has(k)) [].concat(v).forEach(v => store.get(k).delete(String(v))) }); done(n) },
    isSetMember: (k, v, n) => done(n, store.has(k) && store.get(k).has(String(v))),
    isSetMembers: (k, vs, n) => done(n, vs.map(v => store.has(k) && store.get(k).has(String(v)))),
  }

  // Called without a callback, as the plugin's async code does, each call
  // returns a promise, as NodeBB's database does.
  for (const [name, fn] of Object.entries(db)) {
    if (typeof fn !== 'function') continue
    db[name] = (...args) => {
      if (typeof args[args.length - 1] === 'function' || fn.length !== args.length + 1) return fn(...args)
      return new Promise((resolve, reject) => fn(...args, (err, v) => (err ? reject(err) : resolve(v))))
    }
  }

  // Translates [[mi:key, args]] from the plugin's English strings, so log
  // messages can be checked, and marks keys that do not exist.
  const strings = require(path.join(PLUGIN_DIR, 'public/language/en-US/mi.json'))
  const translate = text => String(text).replace(/\[\[mi:(\w+)(?:, ([^\]]*))?\]\]/g, (match, key, args) => {
    if (strings[key] === undefined) return `MISSING(${key})`
    const parts = args ? args.split(', ') : []
    return strings[key].replace(/%(\d)/g, (x, i) => parts[i - 1] ?? x)
  })

  const stubs = {
    './src/database': db,
    './src/meta': {
      config: {},
      // As NodeBB's: a save adds to the stored fields and tells every process.
      settings: {
        get: async hash => ({ ...(store.get(`settings:${hash}`) || {}) }),
        set: async (hash, values, quiet) => {
          stubs['./src/meta'].settings.saves.push({ hash, values, quiet })
          await db.setObject(`settings:${hash}`, values)
          stubs['./src/pubsub'].publish(`action:settings.set.${hash}`, values)
        },
        saves: [],
      },
    },
    './src/pubsub': {
      listeners: {},
      on (event, fn) { (this.listeners[event] = this.listeners[event] || []).push(fn) },
      publish (event, data) { (this.listeners[event] || []).forEach(fn => fn(data)) },
    },
    './src/socket.io/admin': { settings: {} },
    './src/socket.io': {
      in: room => ({ emit: (ev, d) => emitted.push({ room, ev, d }) }),
      server: { emit: (ev, d) => emitted.push({ room: '*', ev, d }) },
    },
    './src/socket.io/plugins': {},
    // Every signed-in user has every global privilege, unless a test changes
    // privileges.denied (a set of uids) or replaces this stub.
    './src/privileges': {
      denied: new Set(),
      given: [],
      global: {
        can: async (privilege, uid) => !stubs['./src/privileges'].denied.has(parseInt(uid, 10)),
        give: async (privileges, group) => { stubs['./src/privileges'].given.push({ privileges, group }) },
      },
    },
    './src/translator': {
      translate: (text, lang, next) => {
        if (typeof lang === 'function') next = lang
        const out = Promise.resolve(translate(text))
        if (next) out.then(next)
        return out
      },
    },
    winston: {
      error: (...a) => logs.push(['error', a.join(' ')]),
      warn: (...a) => logs.push(['warn', a.join(' ')]),
      info: (...a) => logs.push(['info', a.join(' ')]),
      verbose () {},
    },
    nconf: { get: k => (k === 'runJobs' ? false : k === 'secret' ? 'test-secret' : undefined) },
  }

  // The rest of NodeBB's modules come from the devDependencies.
  const mainRequire = require.main.require.bind(require.main)
  require.main.require = id => {
    if (stubs[id]) return stubs[id]
    if (id.startsWith('./src/')) return {}
    return mainRequire(id)
  }

  // No test reaches the network. Avatar fetches fail as if offline.
  global.fetch = async () => { throw new Error('No network in tests') }

  return {
    db,
    logs,
    emitted,
    stubs,
    settings,
    dir: PLUGIN_DIR,
    load: rel => {
      const Config = require(path.join(PLUGIN_DIR, 'lib/config'))
      // Tests set the plugin's settings in h.settings, except those of the
      // settings themselves.
      if (!options.realSettings) Config.settings.get = k => (k === undefined ? settings : settings[k])
      return require(path.join(PLUGIN_DIR, rel))
    },
    // Calls fn(data, callback) and resolves with its result.
    call: (fn, data) => new Promise((resolve, reject) => fn(data, (err, result) => (err ? reject(err) : resolve(result)))),
    tick: (ms = 50) => new Promise(resolve => setTimeout(resolve, ms)),
  }
}
