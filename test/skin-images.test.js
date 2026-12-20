// The pictures drawn from skins, with jimp 1.x (#231).
const test = require('node:test')
const assert = require('node:assert')
const { Jimp } = require('jimp')
const h = require('./helpers/harness')()

const Config = h.load('lib/config')
const { render } = h.load('lib/skins')

const RED = 0xff0000ff
const BLUE = 0x0000ffff

// A skin of the given width, blue but for a red face at (8, 8) and a clear hat.
async function skin (width = 64, height = width) {
  const image = new Jimp({ width, height, color: BLUE })
  const scale = width / 64

  for (let y = 0; y < 8 * scale; y++) {
    for (let x = 0; x < 8 * scale; x++) {
      image.setPixelColor(RED, 8 * scale + x, 8 * scale + y)
      image.setPixelColor(0, 40 * scale + x, 8 * scale + y)
    }
  }

  return image.getBuffer('image/png')
}

const call = fn => new Promise((resolve, reject) => fn((err, v) => err ? reject(err) : resolve(v)))
const pixels = async buffer => {
  const image = await Jimp.read(buffer)
  const out = []
  image.scan(0, 0, image.bitmap.width, image.bitmap.height, (x, y) => out.push(image.getPixelColor(x, y)))
  return { width: image.bitmap.width, height: image.bitmap.height, out }
}

test('the Mojang transform gives the face at the size asked for', async () => {
  const face = await pixels(await call(async next => Config.cdns.mojang.transform(await skin(), 16, next)))
  assert.strictEqual(face.width, 16)
  assert.strictEqual(face.height, 16)
  assert.ok(face.out.every(c => c === RED))
})

test('the pocket transform reads HD skins and answers base64', async () => {
  const base = (await skin(128)).toString('base64')
  const out = await call(next => Config.pocket.transformAvatar(base, 8, next))

  const face = await pixels(Buffer.from(out, 'base64'))
  assert.strictEqual(face.width, 8)
  assert.ok(face.out.every(c => c === RED))
})

test('the Brony transform puts the hair over the face', async () => {
  const face = await pixels(await call(async next => Config.cdns.brony.transform(await skin(64, 32), 8, next)))
  assert.strictEqual(face.width, 8)
  assert.ok(face.out.every(c => c === RED), 'the clear hair leaves the face')
})

test('the drawn styles have the size asked for', async () => {
  const png = await skin()

  const flat = await pixels(await call(next => render(png, 'helmavatar', 24, next)))
  assert.strictEqual(flat.width, 24)
  assert.ok(flat.out.every(c => c === RED))

  const cube = await pixels(await call(next => render(png, 'head', 24, next)))
  assert.strictEqual(cube.height, 24)
  assert.strictEqual(cube.out[0] & 0xff, 0, 'the corner of a cube is clear')
  assert.ok(cube.out.includes(RED), 'the face shows')
})

test('pictures that are not skins are refused', async () => {
  const small = await new Jimp({ width: 16, height: 16, color: RED }).getBuffer('image/png')

  await assert.rejects(call(next => render(small, 'head', 32, next)), /Not a skin/)
  await assert.rejects(call(next => Config.cdns.mojang.transform(small, 32, next)), /Not a skin/)
  await assert.rejects(call(next => Config.pocket.transformAvatar(small.toString('base64'), 32, next)), /Not a skin/)
  await assert.rejects(call(next => render(Buffer.from('not a png'), 'head', 32, next)))
  await assert.rejects(call(next => Config.cdns.brony.transform(Buffer.from('not a png'), 32, next)))
})
