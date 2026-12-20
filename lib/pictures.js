// Checks on pictures before they are decoded or stored.
//
// Skins, faces and server icons are small PNGs. A picture can say in its
// header that it is far larger than its file: a PNG of a few hundred KB can
// decode to more than a gigabyte. So only PNGs are decoded, and only once
// their header says they are of a size a skin can be.

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IHDR = Buffer.from('IHDR')

// The most an avatar or skin download may be, and the largest picture that
// is decoded: HD skins are 1024 pixels wide.
const MAX_PICTURE_BYTES = 256 * 1024
const MAX_PICTURE_SIDE = 1024

// The width and height of a PNG, from its header, or null if it is not one.
// The header is the first chunk of every PNG.
function pngSize (buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE) || !buffer.subarray(12, 16).equals(IHDR)) return null

  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

// An error for a picture that is not a PNG, or too large to decode.
// maxSide: the largest width or height allowed, MAX_PICTURE_SIDE if not given.
function checkPicture (buffer, next, maxSide = MAX_PICTURE_SIDE) {
  const size = pngSize(buffer)

  if (!size) return next(new Error('Not a PNG.'))
  if (!size.width || !size.height || size.width > maxSide || size.height > maxSide) return next(new Error('The picture is too large.'))

  next()
}

// The PNG in base64 text, as a buffer, with or without the
// "data:image/png;base64," in front, or null if it is not one that passes
// checkPicture and is at most maxBytes long.
function decodeBase64Png (text, maxBytes, maxSide) {
  if (typeof text !== 'string') return null

  // Old servers put line breaks in their icons.
  const base = text.replace(/^data:image\/png;base64,/, '').replace(/\s+/g, '')

  if (!base || base.length > Math.ceil(maxBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base)) return null

  const buffer = Buffer.from(base, 'base64')
  let ok = false

  checkPicture(buffer, err => { ok = !err }, maxSide)

  return ok && buffer.length <= maxBytes ? buffer : null
}

// True if a PNG has one picture only. An animated PNG has an acTL chunk
// before its first IDAT, and each of its frames is decoded by the browser.
function isStillPng (buffer) {
  let offset = 8

  while (offset + 8 <= buffer.length) {
    const type = buffer.toString('latin1', offset + 4, offset + 8)

    if (type === 'acTL') return false
    if (type === 'IDAT') return true

    // Length, type, data and CRC.
    offset += 12 + buffer.readUInt32BE(offset)
  }

  return false
}

// A server icon is 64 pixels square, the only size the game and the
// proxies take, and a few KB. It is sent to every visitor's browser.
const MAX_ICON_BYTES = 64 * 1024
const MAX_ICON_SIDE = 64

// The icon a server sent, as the "data:image/png;base64,..." it is stored
// as, or '' if it is not a still PNG of an icon's size.
function serverIcon (text) {
  const png = decodeBase64Png(text, MAX_ICON_BYTES, MAX_ICON_SIDE)

  return png && isStillPng(png) ? `data:image/png;base64,${png.toString('base64')}` : ''
}

module.exports = {
  MAX_ICON_BYTES,
  MAX_ICON_SIDE,
  serverIcon,
  isStillPng,
  PNG_SIGNATURE,
  MAX_PICTURE_BYTES,
  MAX_PICTURE_SIDE,
  pngSize,
  checkPicture,
  decodeBase64Png,
}
