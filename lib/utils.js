// Utilities

const {
  request,
} = require('./nodebb')
const Logger = require('./logger')

const crypto = require('crypto')

const humanize = require('humanize-duration')

const formatColors = {
  0: '#333333', 1: '#0000AA', 2: '#00AA00', 3: '#00AAAA', 4: '#AA0000', 5: '#AA00AA', 6: '#FFAA00', 7: '#AAAAAA',
  8: '#555555', 9: '#5555FF', a: '#55FF55', b: '#55FFFF', c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
}

// The style of a piece of text after the format codes that came before it.
// TODO: k, the magic character.
const formatStyle = ({ color, l, m, n, o }) => [
  `font-style: ${o ? 'italic' : 'normal'};`,
  `font-weight: ${l ? 'bold' : 'normal'};`,
  m || n ? `text-decoration:${n ? ' underline' : ''}${m ? ' line-through' : ''};` : '',
  color ? `color:${color};` : '',
].filter(Boolean).join(' ')

// Square brackets too, as NodeBB's translator.escape does: older NodeBB
// versions run rendered HTML through the translator, which would turn
// "[[namespace:key, ...]]" in a chat message or a player's name into the
// HTML of that translation. The browser shows the entities as brackets.
const escapeHTML = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;').replace(/\[/g, '&lsqb;').replace(/\]/g, '&rsqb;')

// The entities the forum writes in the text of a notification or translation.
const ENTITIES = { quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', amp: '&', lsqb: '[', rsqb: ']', comma: ',', percnt: '%' }

function decodeEntity (entity, decimal, hex, name) {
  if (name) return Object.prototype.hasOwnProperty.call(ENTITIES, name.toLowerCase()) ? ENTITIES[name.toLowerCase()] : entity

  const code = decimal ? parseInt(decimal, 10) : parseInt(hex, 16)
  // Not a character, or one that would break the line in the game's chat.
  return code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
}

const decodeEntities = text => String(text).replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));/gi, decodeEntity)

// A player's name as a Minecraft server reports it, for the lists and
// chat. Minecraft's own names are 16 characters of letters, digits and _,
// Bedrock's a little longer with a prefix and spaces. Never a colon (the
// player lists store "name:id") or the characters of HTML and of the
// forum's translation keys, nor those that would change the address of the
// player's picture.
const isReportedName = name => typeof name === 'string' && /^[^\u0000-\u001f\u007f:[\]<>"'&\\/?#%]{1,64}$/.test(name) && !/\p{Surrogate}/u.test(name)

// A player's id: a UUID, with or without its dashes, or a Bedrock id.
const isReportedId = id => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(id)

// Format codes: § and a letter or digit, as the game has them, and & and one,
// as plugins and admins write them. A capital after "R&" or "Q&" is text, as
// in "R&D" and "Q&A": codes are written in lower case, or after no letter.
//
// Any other colour is six codes after an x, as in "§x§f§f§8§8§0§0", or as
// plugins write it, "&#ff8800".
const GAME_COLOR = '(?:§|\\\\u00A7)[xX](?:(?:§|\\\\u00A7)[0-9a-fA-F]){6}'
const FORMAT_CODE = new RegExp(`(${GAME_COLOR}|&x(?:&[0-9a-fA-F]){6}|[&§]#[0-9a-fA-F]{6}|(?:§|\\\\u00A7)[0-9a-fk-orA-FK-OR]|&[0-9a-fk-orR]|(?<![A-Za-z0-9])&[A-FK-O])`)
const FORMAT_CODES = new RegExp(FORMAT_CODE.source, 'g')
// What players type is shown in game with its & as they are.
const GAME_FORMAT_CODE = new RegExp(`(${GAME_COLOR}|(?:§|\\\\u00A7)[0-9a-fk-orA-FK-OR])`)

// What a format code stands for: its letter or digit, in lower case, or its
// colour, as "#ff8800".
const readFormatCode = code => {
  const digits = code.replace(/\\u00A7|[§&#]/g, '').toLowerCase()
  return digits.length >= 6 ? `#${digits.slice(-6)}` : digits
}

// Turns Minecraft format codes into spans, beside each other: a name in many
// colours has a code for every letter. The text between the codes is
// escaped, it comes from the Minecraft server and its players.
const parseFormatCodes = (text, codes = FORMAT_CODE) => {
  if (!text) return ''

  let html = ''
  let format = null

  String(text).split(codes).forEach((part, i) => {
    // Odd parts are the codes.
    if (i % 2 === 0) {
      if (part) html += format ? `<span style="${formatStyle(format)}">${escapeHTML(part)}</span>` : escapeHTML(part)
      return
    }

    const code = readFormatCode(part)
    const color = code[0] === '#' ? code : formatColors[code]

    // A colour ends the bold, italic and underlined text before it, as in the game.
    format = color || code === 'r' ? { color } : { ...format, [code]: true }
  })

  return html
}

// The text without its Minecraft format codes.
const stripFormatCodes = text => String(text || '').replace(FORMAT_CODES, '')

// The format codes in a text, see readFormatCode.
const findFormatCodes = text => (String(text || '').match(FORMAT_CODES) || []).map(readFormatCode)

// What a list shows for a player: the name, or the start of the id of one
// whose name isn't known.
const playerLabel = ({ name, id }) => name || `${String(id || '').replace(/^pocket:/, '').slice(0, 8)}…`

// A chat message from the game, as HTML.
const parseChatCodes = text => parseFormatCodes(text, GAME_FORMAT_CODE)

// Text of at most `length` characters that every database can store:
// PostgreSQL refuses null characters and halves of an emoji, such as one the
// limit cuts in two.
const clip = (text, length) => String(text).replace(/\u0000/g, '').slice(0, length).replace(/\p{Surrogate}/gu, '')

const parseVersion = version => {
  if (version) {
    const parsed = /\(MC:[^\d]*(\d+\.\d+(\.\d+)?)[^\d]*\)/.exec(version)
    if (parsed && parsed[1]) {
      version = parsed[1]
    }
  } else {
    version = 'unknown'
  }
  return version
}

const formatAddress = server => {
  const hostarray = server.address.split(/:/g)
  if (hostarray.length > 1) {
    if (hostarray.length === 2) {
      server.host = hostarray[0]
      server.port = hostarray[1]
    } else {
      Logger.error(`[[mi:log_invalid_host, ${Logger.arg(server.address)}]]`)
      server.host = '0.0.0.0'
    }
  }
  return server
}

// TODO: Make sure it's really an IP.
const isIP = string => !isNaN(parseInt(string.substring(0, 1)))

const verifyAddress = (server, next) => {
  server.host = '0.0.0.0'
  server.port = '25565'
  next(null, server)
}

const getPingStampsByRecency = (minutes, trim, next) => {
  const stamps = []
  const now = Math.round(Date.now() / 60000) * 60000
  let minute
  for (minute = 0; minute < minutes; minute++) {
    stamps.push(now - (minute * 60000))
  }
  next(null, stamps)
}

const getPingStampsByRange = (start, stop, trim, next) => {
  next()
}

const getUUID = (name, next) => {
  Logger.verbose(`Fetching UUID for name: ${name}`)
  request({url: `https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`, json: true}, (err, response, body) => {
    if (!err && response.statusCode == 200 && body && typeof body.id === 'string' && /^[0-9a-fA-F]{32}$/.test(body.id)) {
      next(null, body.id.toLowerCase())
    } else {
      next(err || new Error(`Mojang has no player named ${name}.`))
    }
  })
}

function getProfile (id, next) {
  Logger.verbose(`Fetching Profile for uuid: ${id}`)
  request({url: `https://sessionserver.mojang.com/session/minecraft/profile/${encodeURIComponent(id)}`, json: true}, (err, response, body) => {
    if (err) return next(err)
    if (response.statusCode == 200) {
      Logger.debug('Profile:', body)
      next(null, body)
    } else {
      next(new Error('Unexpected response from Mojang.'))
    }
  })
}

// Gets the url of a player's current skin from their Mojang profile.
// (The old skins.minecraft.net/MinecraftSkins/{name}.png endpoint no longer exists.)
function getSkinUrl (id, next) {
  request({url: `https://sessionserver.mojang.com/session/minecraft/profile/${encodeURIComponent(id)}`, json: true}, (err, response, body) => {
    if (err) return next(err)
    if (response.statusCode != 200) return next(new Error('Unexpected response from Mojang.'))

    try {
      const property = body.properties.find(property => property.name === 'textures')
      const textures = JSON.parse(Buffer.from(property.value, 'base64').toString())

      next(null, textures.textures.SKIN.url.replace(/^http:/, 'https:'))
    } catch (e) {
      // Players without a custom skin have no SKIN texture.
      const err = new Error(`No skin found for uuid: ${id}`)
      err.noSkin = true
      next(err)
    }
  })
}

const trimUUID = uuid => uuid.replace(/-/g, '')

// A Bedrock player who joined through Geyser and Floodgate. Floodgate gives
// them an id starting with sixteen zeros, which Mojang doesn't recognize.
const isFloodgateId = id => /^0{16}[0-9a-f]{16}$/i.test(trimUUID(String(id || '')))

const untrimUUID = uuid => {
  if (uuid.match('-')) return uuid
  return `${uuid.slice(0, 8)}-${uuid.slice(8, 12)}-${uuid.slice(12, 16)}-${uuid.slice(16, 20)}-${uuid.slice(20, 32)}`
}

const getKey = (data, next) => {
  if (next) {
    crypto.randomBytes(10, (err, buf) => {
      next(null, {key: buf.toString('base64').replace(/[/+]/g,'-')})
    })
  } else {
    return crypto.randomBytes(10).toString('base64').replace(/[/+]/g,'-')
  }
}

// The vote sites the vote list widget offers, as in its settings form.
const voteServices = [
  { service: 'minecraftservers_org', name: 'MinecraftServers.org' },
  { service: 'minecraft-server-list_com', name: 'Minecraft-Server-List.com' },
  { service: 'planetminecraft_com', name: 'PlanetMinecraft.com' },
  { service: 'minestatus.net', name: 'MineStatus.net' },
  { service: 'minecraftforum.net', name: 'MinecraftForum.net' },
  { service: 'votemc.com', name: 'VoteMC.com' },
  { service: 'minecraft-mp.com', name: 'Minecraft-MP.com' },
  { service: 'topg.org', name: 'TopG.org' },
  { service: 'mineservers.com', name: 'MineServers.com' },
  { service: 'minetrack.net', name: 'MineTrack.net' },
  { service: 'minecraftiplist.com', name: 'MinecraftIPList.com' },
  { service: 'mcs-list.org', name: 'MCS-List.org' },
  { service: 'mcserverstatus.com', name: 'MCServerStatus.com' },
  { service: 'minecraftserverland.com', name: 'MinecraftServerLand.com' },
  { service: 'vote4craft.net', name: 'Vote4Craft.net' },
  { service: 'minecraftserverlist.eu', name: 'MinecraftServerList.eu' },
  { service: 'theminecraftserverlist.com', name: 'TheMinecraftServerList.com' },
  { service: 'minecraftservers.net', name: 'MinecraftServers.net' },
  { service: 'minepick.com', name: 'MinePick.com' },
  { service: 'mc-serverlist.com', name: 'MC-ServerList.com' },
  { service: 'minecraftserverfinder.com', name: 'MinecraftServerFinder.com' },
  { service: 'serverlistminecraft.com', name: 'ServerListMinecraft.com' },
  { service: 'minequery.net', name: 'MineQuery.net' },
  { service: 'gametracker.com', name: 'GameTracker.com' },
]

const parseMillisecondsDuration = (milliseconds, locale) => humanize(milliseconds, { language: locale || 'en', units: ['d', 'h', 'm'], round: true })
const parseMinutesDuration = (minutes, locale) => humanize(minutes * 60 * 1000, { language: locale || 'en', units: ['d', 'h', 'm'], round: true })

// A play time in words, in the visitor's language: "en-GB" is "en", "pt-BR"
// is "pt_BR" or else "pt", and English when humanize-duration has neither.
// short: to the nearest hour or so, where there is little room: "21d 7h", or
// in other languages only the largest unit, "21 Tage".
const shortEnglish = { d: () => 'd', h: () => 'h', m: () => 'm' }

function formatPlaytime (ms, lang, short) {
  const code = String(lang || '').replace('-', '_')
  const base = code.split('_')[0]

  // humanize-duration has the Norwegian of Norway's forums, "nb", as "no".
  for (const language of [code, base, ...(base === 'nb' || base === 'nn' ? ['no'] : []), 'en']) {
    const options = { units: ['d', 'h', 'm'], round: true, language }
    if (short) Object.assign(options, language === 'en' ? { language: 'short', languages: { short: shortEnglish }, spacer: '', delimiter: ' ', largest: 2 } : { largest: 1 })

    try {
      return humanize(ms, options)
    } catch (e) {}
  }
  return ''
}

const getHumanTime = stamp => {
  const date = new Date(parseInt(stamp, 10)), hours = date.getHours() < 13 ? (date.getHours() === 0 ? 12 : date.getHours()) : date.getHours() - 12, minutes = (date.getMinutes() < 10 ? '0' : '') + date.getMinutes(), meridiem = date.getHours() < 12 ? 'AM' : 'PM'

  return `${hours}:${minutes} ${meridiem}`
}

function noop () {}

// A colour an admin chose in a form, or ''. A colour field always has a
// value, black until it is changed, so black is no choice: used as one, the
// fields left alone would hide the text on a dark forum.
const chosenColor = value => (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) && value !== '#000000' ? value : '')

// Black or white, whichever is read more easily on a colour.
function readableOn (color) {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16))

  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#000000' : '#ffffff'
}

module.exports = {
  chosenColor,
  readableOn,
  parseFormatCodes,
  parseChatCodes,
  stripFormatCodes,
  findFormatCodes,
  clip,
  escapeHTML,
  playerLabel,
  decodeEntities,
  isReportedName,
  isReportedId,
  parseVersion,
  formatAddress,
  isIP,
  verifyAddress,
  getPingStampsByRecency,
  getPingStampsByRange,
  getUUID,
  getProfile,
  getSkinUrl,
  isFloodgateId,
  trimUUID,
  untrimUUID,
  getKey,
  voteServices,
  parseMillisecondsDuration,
  parseMinutesDuration,
  formatPlaytime,
  getHumanTime,
  noop,
}
