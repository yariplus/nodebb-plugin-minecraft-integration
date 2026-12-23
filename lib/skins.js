// Skins Model
//
// Stores players' skins and draws the head styles from them:
//   helmavatar  the flat face with the hat layer
//   head        the head as a cube, seen from the front right
//   helmhead    the same with the hat layer
//
// The flat face without a hat is the plain avatar, see avatars.js.

const { async, db, Jimp, JimpMime, request } = require('./nodebb')

const { getUuidFromName, failureList } = require('./players')
const { getSkinUrl } = require('./utils')
const { isValidName, isKnownPlayer, takeUnknownFetch, checkPicture } = require('./avatars')
const { drawInTurn } = require('./drawing')

const Config = require('./config')

const STYLES = ['helmavatar', 'head', 'helmhead']

// The sizes the pictures are drawn at. Others are drawn at the next size
// up, so that the drawn pictures kept for each player stay few, and asking
// for every size in turn can't keep the forum busy drawing.
const SIZES = [16, 24, 32, 48, 64, 128, 256]

// A stored skin is fetched again once it is older than the avatar expiry, and
// shown until the new one is stored.
const isStale = fetched => !fetched || Date.now() - fetched > Config.getAvatarExpiry() * 1000

// A skin is a small picture. Anything larger is not stored.
const MAX_SKIN_BYTES = 64 * 1024

// Drawn pictures, kept so the same picture is not drawn for every request,
// the ones asked for longest ago removed first.
// Key: name:style:size. Value: {buffer, fetched}.
// Limited by their size in bytes: one is from 300 bytes to 25 KB, and most
// are of a small size, about 2 KB. Each counts as a little more than its PNG,
// for what else is kept with it.
const MAX_DRAWN_BYTES = 16 * 1024 * 1024
const DRAWN_OVERHEAD = 512
const drawn = new Map()
let drawnBytes = 0

function forgetDrawn (key) {
  if (!drawn.has(key)) return

  drawnBytes -= drawn.get(key).buffer.length + DRAWN_OVERHEAD
  drawn.delete(key)
}

function keepDrawn (key, picture) {
  forgetDrawn(key)
  drawn.set(key, picture)
  drawnBytes += picture.buffer.length + DRAWN_OVERHEAD

  while (drawnBytes > MAX_DRAWN_BYTES) forgetDrawn(drawn.keys().next().value)
}

// Skin fetches that are under way, by name.
const fetching = new Map()

// The names whose skin could not be fetched in the last minute, so that each
// view of a page with their picture doesn't ask Mojang again.
const failed = failureList()

function fetchSkin (name, next) {
  async.waterfall([
    async.apply(getUuidFromName, name),
    (id, next) => getSkinUrl(id, next),
    (url, next) => request({ url, encoding: null, maxBytes: MAX_SKIN_BYTES }, next),
    (response, body, next) => {
      if (response.statusCode !== 200) return next(new Error('Skin server is down.'))
      if (!body || !body.length || body.length > MAX_SKIN_BYTES) return next(new Error('Not a skin.'))

      checkPicture(body, err => next(err, body))
    },
  ], next)
}

// As in avatars.js: requests for one name share a fetch, and fetches for
// names no Minecraft server has reported count against the budget of
// requests by visitors. Calls back with the
// stored skin, {buffer, fetched}.
function updateSkin (name, next) {
  if (fetching.has(name)) return fetching.get(name).push(next)
  if (failed.has(name)) return next(new Error(`The skin of ${name} could not be fetched, try again later.`))

  fetching.set(name, [next])

  const done = (err, skin) => {
    const waiting = fetching.get(name)
    fetching.delete(name)
    waiting.forEach(next => next(err, skin))
  }

  isKnownPlayer(name, (err, known) => {
    if (!known && !takeUnknownFetch('request')) return done(new Error('Too many skin requests for unknown players.'))

    fetchSkin(name, (err, buffer) => {
      if (err) {
        failed.add(name)
        return done(err)
      }

      const now = Date.now()

      async.series([
        async.apply(db.set, `mi:skin:${name}`, buffer.toString('base64')),
        async.apply(db.sortedSetAdd, 'mi:skins', now, name),
      ], err => done(err, { buffer, fetched: now }))
    })
  })
}

// The player's stored skin: {buffer, fetched}. A stale one is fetched again
// in the background. One that is not stored is fetched in the background,
// and the callback gets an error at once.
function getSkin (name, callback) {
  if (!isValidName(name)) return callback(new Error('Not a Minecraft name.'))

  async.parallel({
    base: async.apply(db.get, `mi:skin:${name}`),
    fetched: async.apply(db.sortedSetScore, 'mi:skins', name),
  }, (err, stored) => {
    if (err) return callback(err)

    const { base, fetched } = stored

    if (!base) {
      updateSkin(name, () => {})
      return callback(new Error(`The skin of ${name} is not stored yet.`))
    }

    if (isStale(fetched)) updateSkin(name, () => {})

    callback(null, { buffer: Buffer.from(base, 'base64'), fetched })
  })
}

// Removes skins that were fetched before the given time.
function clearOldSkins (max, next) {
  db.getSortedSetRangeByScore('mi:skins', 0, -1, 0, max, (err, names) => {
    if (err || !names || !names.length) return next(err)

    async.series([
      async.apply(db.deleteAll, names.map(name => `mi:skin:${name}`)),
      async.apply(db.sortedSetRemove, 'mi:skins', names),
    ], err => next(err))
  })
}

// One 8x8 part of a skin as rows of [r, g, b, a].
// x and y are in the pixels of a 64 pixel wide skin.
function part (bitmap, x, y) {
  const scale = bitmap.width / 64
  const rows = []

  for (let j = 0; j < 8; j++) {
    const row = []

    for (let i = 0; i < 8; i++) {
      const idx = (Math.floor((y + j) * scale) * bitmap.width + Math.floor((x + i) * scale)) * 4

      row.push([bitmap.data[idx], bitmap.data[idx + 1], bitmap.data[idx + 2], bitmap.data[idx + 3]])
    }

    rows.push(row)
  }

  return rows
}

// Puts the hat part over the head part.
function over (base, hat) {
  return base.map((row, j) => row.map((pixel, i) => {
    const top = hat[j][i]
    const a = top[3] / 255

    return [0, 1, 2].map(c => Math.round(top[c] * a + pixel[c] * (1 - a))).concat(255)
  }))
}

// Old skins have no transparency, and their hat area is filled with one
// colour when it is not used. Such a hat is not drawn.
function hasHat (bitmap) {
  const parts = [part(bitmap, 40, 0), part(bitmap, 32, 8), part(bitmap, 40, 8), part(bitmap, 48, 8)]
  const pixels = parts.flat(2)

  if (pixels.some(pixel => pixel[3] < 255)) return pixels.some(pixel => pixel[3] > 0)

  const first = pixels[0]

  return pixels.some(pixel => pixel[0] !== first[0] || pixel[1] !== first[1] || pixel[2] !== first[2])
}

// The three sides of the head that the pictures show.
function headParts (bitmap, withHat) {
  const parts = {
    top: part(bitmap, 8, 0),
    side: part(bitmap, 0, 8),
    front: part(bitmap, 8, 8),
  }

  if (withHat && hasHat(bitmap)) {
    parts.top = over(parts.top, part(bitmap, 40, 0))
    parts.side = over(parts.side, part(bitmap, 32, 8))
    parts.front = over(parts.front, part(bitmap, 40, 8))
  }

  return parts
}

// The parts a picture is made of, 64 pixels each, and how bright each is
// drawn. A pixel of them is known by its place in this order.
const PARTS = [['front', 1], ['top', 0.94], ['side', 0.76]]
const [FRONT, TOP, SIDE] = [0, 64, 128]
const NOTHING = 255

const pick = (part, u, v) => part + Math.min(7, Math.floor(v * 8)) * 8 + Math.min(7, Math.floor(u * 8))

// The pixel that the flat face shows at a point, x and y from 0 to 1.
const flatAt = (x, y) => pick(FRONT, x, y)

// The one that the cube shows, or NOTHING outside it.
// The cube is two units high and about 1.73 wide, in a 2x2 square.
function cubeAt (x, y) {
  const hw = Math.sqrt(3) / 2
  const dx = x * 2 - 1
  const dy = y * 2 - 1

  // The top, a rhombus above the middle corner.
  const a = dx / hw
  const b = -dy * 2
  const tu = (a + b) / 2
  const tw = (b - a) / 2

  if (tu >= 0 && tu < 1 && tw >= 0 && tw < 1) return pick(TOP, tu, 1 - tw)

  // The front, to the right of the middle corner.
  if (dx >= 0) {
    const u = dx / hw
    const v = dy + u / 2

    return u < 1 && v >= 0 && v < 1 ? pick(FRONT, u, v) : NOTHING
  }

  // The player's right side, to the left of it.
  const u = (dx + hw) / hw
  const v = dy + (1 - u) / 2

  return u >= 0 && v >= 0 && v < 1 ? pick(SIDE, u, v) : NOTHING
}

// Each pixel of a picture is the average of SAMPLES x SAMPLES points in it.
const SAMPLES = 3

// Which pixel of the parts each of those points shows, one picture pixel
// after another. It is the same for every player, so it is worked out once for
// each size. All sizes of both shapes are 1.6 MB.
const layouts = new Map()

function layoutOf (size, at) {
  const key = `${at.name}:${size}`
  if (layouts.has(key)) return layouts.get(key)

  const layout = new Uint8Array(size * size * SAMPLES * SAMPLES)
  let i = 0

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) layout[i++] = at((px + (sx + 0.5) / SAMPLES) / size, (py + (sy + 0.5) / SAMPLES) / size)
      }
    }
  }

  layouts.set(key, layout)

  return layout
}

// Draws a square picture.
function draw (size, parts, at) {
  const image = new Jimp({ width: size, height: size, color: 0x00000000 })
  const data = image.bitmap.data
  const layout = layoutOf(size, at)
  const points = SAMPLES * SAMPLES

  // The pixels of the parts, r, g and b times a, then a.
  const colors = new Float64Array(PARTS.length * 64 * 4)
  PARTS.forEach(([name, light], p) => parts[name].flat().forEach((pixel, i) => {
    const a = pixel[3]
    colors.set([pixel[0] * light * a, pixel[1] * light * a, pixel[2] * light * a, a], (p * 64 + i) * 4)
  }))

  for (let idx = 0, i = 0; idx < data.length; idx += 4) {
    let r = 0
    let g = 0
    let b = 0
    let a = 0

    for (const end = i + points; i < end; i++) {
      if (layout[i] === NOTHING) continue

      const color = layout[i] * 4

      r += colors[color]
      g += colors[color + 1]
      b += colors[color + 2]
      a += colors[color + 3]
    }

    if (a > 0) {
      data[idx] = Math.round(r / a)
      data[idx + 1] = Math.round(g / a)
      data[idx + 2] = Math.round(b / a)
      data[idx + 3] = Math.round(a / points)
    }
  }

  return image
}

// A style drawn from a skin, as a PNG buffer.
function render (skin, style, size, next) {
  checkPicture(skin, err => err ? next(err) : renderChecked(skin, style, size, next))
}

function renderChecked (skin, style, size, next) {
  Jimp.read(skin).then(image => {
    const bitmap = image.bitmap

    if (bitmap.width < 64 || bitmap.width % 64 || bitmap.height < bitmap.width / 2) throw new Error('Not a skin.')

    const parts = headParts(bitmap, style !== 'head')

    return draw(size, parts, style === 'helmavatar' ? flatAt : cubeAt).getBuffer(JimpMime.png)
  }).then(buffer => process.nextTick(next, null, buffer), err => process.nextTick(next, err))
}

const pickSize = size => {
  size = parseInt(size, 10) || 0

  return SIZES.find(allowed => allowed >= size) || SIZES[SIZES.length - 1]
}

// The picture of a player's head in a style, as a PNG buffer.
// ip: the address of the visitor who asks, see drawing.js.
function getHead (name, style, size, callback, ip) {
  if (STYLES.indexOf(style) === -1) return callback(new Error('No such style.'))

  size = pickSize(size)

  getSkin(name, (err, skin) => {
    if (err) return callback(err)

    const key = `${name}:${style}:${size}`
    const have = drawn.get(key)

    if (have && have.fetched === skin.fetched) {
      // As the one asked for last.
      keepDrawn(key, have)
      return callback(null, have.buffer)
    }

    const drawHead = next => render(skin.buffer, style, size, (err, buffer) => {
      if (!err) keepDrawn(key, { buffer, fetched: skin.fetched })
      next(err, buffer)
    })

    drawInTurn(`${key}:${skin.fetched}`, ip, drawHead, (err, buffer) => {
      // The one drawn from the player's skin before is better than none.
      if (err && err.busy && have) return callback(null, have.buffer)

      callback(err, buffer)
    })
  })
}

module.exports = {
  STYLES,
  SIZES,
  pickSize,
  clearOldSkins,
  getSkin,
  getHead,
  render,
}
