// Logger
//
// Logger.error, warn, info, verbose and debug write to NodeBB's log when the
// plugin's Log Level setting is at least that level.
//
// A message may hold translation strings, such as
//   Logger.warn('[[mi:log_not_connected, ' + name + ']]')
// which are written in the forum's default language. Anything after the
// message is added to it: an Error as its message, with its stack at the
// debug level, and other values as Node prints them.

const util = require('util')

const { winston, translator } = require('./nodebb')

const meta = require.main.require('./src/meta')

const PREFIX = '[Minecraft Integration] '

const levels = {
  none: 0,
  error: 1,
  warn: 2,
  info: 3,
  verbose: 4,
  debug: 5,
}

// Lazy require: config.js loads modules that log, so requiring it up front
// would be circular.
const currentLevel = () => {
  const level = levels[require('./config').settings.get('logLevel')]

  return level === undefined ? levels.info : level
}

function format (extra) {
  return extra.map(value => {
    if (value instanceof Error) return currentLevel() >= levels.debug && value.stack ? value.stack : value.message
    if (typeof value === 'string') return value

    return util.inspect(value, { depth: 3, breakLength: 120 })
  }).join(' ')
}

// Lazy require: utils.js logs too.
const decode = text => require('./utils').decodeEntities(text)

// A value put inside a translation string must not end it or split it.
const arg = value => String(value).replace(/[\[\],]/g, ' ').trim()

function createLevel (levelname, minlevel) {
  return (message, ...extra) => {
    let level

    try {
      level = currentLevel()
    } catch (e) {
      // Before the settings are loaded.
      level = levels.info
    }

    if (level < minlevel) return

    const write = text => winston[levelname](PREFIX + [text].concat(extra.length ? format(extra) : []).join(' '))

    message = String(message)

    if (message.indexOf('[[') === -1) return write(message)

    // The translator escapes the values for HTML, which a log is not.
    translator.translate(message, meta.config.defaultLang || 'en-GB').then(text => write(decode(text)), () => write(message))
  }
}

module.exports = {
  arg,
  error: createLevel('error', levels.error),
  warn: createLevel('warn', levels.warn),
  // The verbose and debug levels are written as info, so that the plugin's
  // own Log Level decides and not NodeBB's.
  info: createLevel('info', levels.info),
  verbose: createLevel('info', levels.verbose),
  debug: createLevel('info', levels.debug),
}
