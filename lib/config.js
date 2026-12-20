// TODO: This module sucks.

const {
  Jimp,
  JimpMime,
  request,
  Settings,
} = require('./nodebb')

const Utils = require('./utils')
const { checkPicture } = require('./pictures')

// Calls back with the PNG of the picture a promise gives, outside the promise,
// so an error thrown by the callback isn't taken for an image error.
const pngTo = (promise, next) => promise
  .then(image => image.getBuffer(JimpMime.png))
  .then(buffer => process.nextTick(next, null, buffer), err => process.nextTick(next, err))

// A crop outside the picture would copy uninitialised memory, so the
// transforms check the size first.
const crop = (image, x, y, w, h) => image.crop({ x, y, w, h })

// Nearest-neighbour algorithm.
function resize (image, width, height) {
  const result = new Jimp({ width, height })
  const _width = image.bitmap.width
  const _height = image.bitmap.height
  const x_ratio = _width / width
  const y_ratio = _height / height
  const pixels = []
  let px, py

  image.scan(0, 0, _width, _height, (x, y, idx) => {
    pixels.push(image.getPixelColor(x, y))
  })

  for (let i = 0; i < height; i++) {
    for (let j = 0; j < width; j++) {
      px = Math.floor(j * x_ratio)
      py = Math.floor(i * y_ratio)
      result.setPixelColor(pixels[Math.floor((py * _height) + px)], j, i)
    }
  }

  return result
}

const Config = module.exports = {
  cdns: {
    mojang: {
      url: 'https://sessionserver.mojang.com/session/minecraft/profile/{uuid}', // Resolved to the skin texture in avatars.js
      variables: {
        size: { name: "Size", number: true, default: 32 },
        style: { name: "Style", select: true, values: {
          avatar: { name: "Flat Head", default: true }
        }}
      },
      transform (buffer, size, next) {
        pngTo(Jimp.read(buffer).then(image => {
          if (image.bitmap.width < 64 || image.bitmap.height < 32) throw new Error('Not a skin.')

          return resize(crop(image, 8, 8, 8, 8), size, size)
        }), next)
      }
    },
    brony: {
      url: 'https://minelpskins.voxelmodpack.com/skins/{uuid}.png',
      variables: {
        size: { name: "Size", number: true, default: 32 },
        style: { name: "Style", select: true, values: {
          avatar: { name: "Flat Head", default: true }
        }}
      },
      transform (buffer, size, next) {
        pngTo(Jimp.read(buffer).then(image => {
          if (image.bitmap.width < 8 || image.bitmap.height < image.bitmap.width / 4) throw new Error('Not a skin.')

          const scale = image.bitmap.width / 8

          const face = crop(image.clone(), scale, scale, scale, scale)
          const hair = crop(image, scale * 5, scale, scale, scale)

          face.composite(hair, 0, 0)

          return resize(face, size, size)
        }), next)
      }
    },
    cravatar: {
      url: 'https://cravatar.eu/{style}/{name}/{size}',
      variables: {
        size: { name: "Size", number: true, default: 32 },
        style: { name: "Style", select: true, values: {
          avatar: { name: "Flat Head" },
          helmavatar: { name: "Flat Head with Helm", default: true },
          head: { name: "Perspective Head" },
          helmhead: { name: "Perspective Head with Helm" }
        }}
      }
    },
    minotar: {
      url: 'https://minotar.net/{style}/{name}/{size}',
      variables: {
        size: { name: "Size", number: true, default: 32 },
        style: { name: "Style", select: true, values: {
          avatar: { name: "Flat Head" },
          helm: { name: "Flat Head with Helm", default: true },
          cube: { name: "Perspective Head" },
          body: { name: "Flat Body" },
          'armor/body': { name: "Flat Body with Armor" },
          bust: { name: "Flat Bust" },
          'armor/bust': { name: "Flat Bust with Armor" }
        }}
      }
    }
  },
  steve: 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAAXNSR0IArs4c6QAAAAlwSFlzAAALEwAACxMBAJqcGAAAAAd0SU1FB90KBgcJNY+Ri8MAAAAZdEVYdENvbW1lbnQAQ3JlYXRlZCB3aXRoIEdJTVBXgQ4XAAABgklEQVRo3u2aPUvDUBSGkyZpquLHZB0E3R3UvXQUP0bdHQo6+BNEV0VxcRHEydEiDjp06tBZB1eF+kFRO5RCqZa0SeMfeDIEjCK8Z3zuzb15wuGcXBJzdnrYoPD7iA3bTCH3Ap/X8QPkqRSv49gW8jDk++FV/lFIQAISkMDfhh1V76PCD/mCoUwa+WjaRB4YXO8bbY/nh4FSSAISkIAEEugDUQOHW+vIXYfr/UBmBHnns8UbWPzsmh9vyPevSkohCUhAAhL4+TAvdjZwYNB1kX95/L5uWTy/2Woin8qOI395flAKSUACEpDAL54Hour9yvYx8tX8AfJCvhqr3p/cZJFfVo6QF3c3lUISkIAEJJDAeeCssIAD2YlJbhzuGPLrcjnWxmuLOeS110fk1XpDKSQBCUhAAgmcB9o9/v7arfH7fbFyi3xpZj7Wxnun58iXc3PcsAxHKSQBCUhAAgn0gaf3Og70+/F+JCrd3yG3HDvWOu0O9yWv11UKSUACEpDAz8c3YzNWaIbjJFkAAAAASUVORK5CYII=',
  pocket: {
    // The face from a skin, as base64 of a PNG.
    transformAvatar (base, size, next) {
      const buffer = Buffer.from(String(base || ''), 'base64')
      let unfit = null

      // Only a PNG of a skin's size is decoded: see pictures.js.
      checkPicture(buffer, err => { unfit = err })
      if (unfit) return process.nextTick(next, unfit)

      pngTo(Jimp.read(buffer).then(image => {
        const { width, height } = image.bitmap

        if (width < 64 || width % 64 || height < width / 2) throw new Error('Not a skin.')

        // The face is the 8x8 square at (8, 8) of a 64 pixel wide skin.
        const scale = width / 64

        return resize(crop(image, 8 * scale, 8 * scale, 8 * scale, 8 * scale), size, size)
      }), (err, buffer) => {
        next(err, buffer ? buffer.toString('base64') : null)
      })
    }
  }

}

const defaultSettings = {
  'avatarCDN': 'mojang',
  'avatarExpiry': 60,
  'pingExpiry': 365,
  'showDisplayNames': 0,
  'showPrefixes': 0,
  'requireLink': 0,
  'gameNotifications': 1,
  'maxPlayersPerUser': 0,
  'allowSharedPlayers': 1,
  'webChatDelay': 3,
  'useDefaultColors': 0,
  'defaultColorMOTD': '#000000',
  'defaultColorLabels': '#000000',
  'defaultColorText': '#000000',
  'logLevel': 'info',
  'defaultAvatar': '',
  'linkableGroups': '',
}

Config.init = () => {
  // Sync get settings.
  Config.settings = new Settings('minecraft-integration', '0.6.0', defaultSettings)
  Config.steveBuffer = Buffer.from(Config.steve, 'base64')
}

// Async get settings.
Config.getSettings = (data, next) => {
  data = data || {}
  next(null, Config.settings.get(data.key))
}

Config.logSettings = () => {
  // Lazy require: logger.js depends on this module.
  require('./logger').debug('Settings:', Config.settings.get())
}

// The picture used for a player whose avatar cannot be fetched: the one set
// in the settings, a PNG as base64, or Steve.
const MAX_DEFAULT_AVATAR = 100 * 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
let defaultAvatar = { base: null, buffer: null }

Config.getDefaultAvatar = () => {
  const base = Config.settings.get('defaultAvatar')

  if (typeof base !== 'string' || !base) return Config.steveBuffer
  if (base === defaultAvatar.base) return defaultAvatar.buffer

  let buffer = Config.steveBuffer

  if (base.length <= MAX_DEFAULT_AVATAR * 4 / 3 + 4 && /^[A-Za-z0-9+/]+={0,2}$/.test(base)) {
    const decoded = Buffer.from(base, 'base64')

    if (decoded.length <= MAX_DEFAULT_AVATAR && decoded.subarray(0, 8).equals(PNG_SIGNATURE)) buffer = decoded
  }

  defaultAvatar = { base, buffer }

  return buffer
}

// How many players one user may link. 0 is no limit.
Config.getMaxPlayersPerUser = () => {
  const max = parseInt(Config.settings.get('maxPlayersPerUser'), 10)
  return max > 0 ? max : 0
}

// The forum groups made by an admin that the servers may link to their
// ranks, as listed in the settings, one a line.
Config.getLinkableGroups = () => {
  const list = Config.settings.get('linkableGroups')

  return typeof list === 'string' ? list.split('\n').map(name => name.trim()).filter(Boolean) : []
}

// Whether a player that is linked to one user may be linked to another too.
Config.getAllowSharedPlayers = () => parseInt(Config.settings.get('allowSharedPlayers'), 10) !== 0

// Seconds after which a stored avatar or skin is fetched again: the
// avatarExpiry setting, in minutes. The stored one is shown until then.
Config.getAvatarExpiry = () => {
  const minutes = parseFloat(Config.settings.get('avatarExpiry'))
  return (minutes >= 1 ? Math.min(minutes, 60 * 24 * 30) : 60) * 60
}

Config.getPingExpiry = () => Config.settings.get('pingExpiry') ? (Config.settings.get('pingExpiry') * 24 * 60 * 60) : (365 * 24 * 60 * 60)

// Seconds a user must wait between web chat messages. 0 turns the limit off.
Config.getWebChatDelay = () => {
  const delay = parseFloat(Config.settings.get('webChatDelay'))
  return delay >= 0 ? Math.min(delay, 3600) : 3
}

// The forum-wide default colours for widgets, or an empty object if they are off.
Config.getDefaultColors = () => {
  if (parseInt(Config.settings.get('useDefaultColors'), 10) !== 1) return {}

  const color = key => {
    const value = Config.settings.get(key)
    return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : ''
  }

  return {
    colorMOTD: color('defaultColorMOTD'),
    colorLabels: color('defaultColorLabels'),
    colorText: color('defaultColorText'),
  }
}

Config.getPlayerExpiry = () => 1000 * 60 * 60 * 24

// The avatar source to use: the one asked for if it is known, else the one
// set in the settings, else Mojang. A server can have its own, see
// Config.getServerAvatarSource in servers.js.
Config.getAvatarSource = source => {
  if (typeof source === 'string' && Object.prototype.hasOwnProperty.call(Config.cdns, source)) return source

  const cdn = Config.settings.get('avatarCDN')

  return typeof cdn === 'string' && Object.prototype.hasOwnProperty.call(Config.cdns, cdn) ? cdn : 'mojang'
}

// The size and style from the settings, limited to what the source supports.
// The settings hold the variables of the forum's own source, so a style
// that another source does not offer becomes that source's default style.
Config.getAvatarVariables = source => {
  const cdn = Config.cdns[Config.getAvatarSource(source)]
  const vars = Config.settings.get('avatarVariables') || {}
  const out = {}

  out.size = parseInt(vars.size, 10) > 0 ? Math.min(parseInt(vars.size, 10), 512) : 32

  const styles = cdn.variables && cdn.variables.style ? cdn.variables.style.values : {}
  const names = Object.keys(styles)

  out.style = names.indexOf(vars.style) !== -1 ? vars.style : (names.find(name => styles[name].default) || names[0] || 'avatar')

  return out
}

Config.getAvatarUrl = (data, callback) => {
  const { name } = data
  const source = Config.getAvatarSource(data.cdn)
  const vars = Config.getAvatarVariables(source)

  let url = Config.cdns[source].url.replace('{name}', name)

  for (let prop in vars) {
    url = url.replace(`{${prop}}`, vars[prop])
  }

  callback(null, url)
}

Config.getAvatarCDN = (data, next) => {
  if (!(data && data.cdn && Config.cdns[data.cdn] && Config.cdns[data.cdn].variables)) return next()

  const { url, variables } = Config.cdns[data.cdn]

  next(null, { url, variables })
}

const levels = {
  'none': 0,
  'error': 1,
  'warn': 2,
  'info': 3,
  'verbose': 4,
  'debug': 5,
}

Config.getLogLevel = () => levels[Config.settings.get('logLevel')]
