// Pictures are drawn one at a time, and visitors take turns.
const test = require('node:test')
const assert = require('node:assert')
const { Jimp } = require('jimp')
const h = require('./helpers/harness')()

const { db } = h
h.load('lib/config').steveBuffer = Buffer.from('the default avatar')
const { MAX_WAITING, drawInTurn } = h.load('lib/drawing')
const { getHead, render, STYLES, SIZES } = h.load('lib/skins')
const Avatars = h.load('lib/avatars')
const { getHeadStyle } = h.load('lib/controllers/controllers-avatars')

// A drawing that takes no time, and notes when it is drawn.
const order = []
const ask = (key, ip) => new Promise((resolve, reject) => drawInTurn(key, ip, next => {
  order.push(key)
  setImmediate(next, null, key)
}, (err, value) => (err ? reject(err) : resolve(value))))
const results = async asked => (await Promise.allSettled(asked)).map(result => result.status)

// Fills the queue, and holds it up until the function returned is called.
async function fill (ip) {
  let release
  const held = new Promise(resolve => drawInTurn('held', ip, next => { release = next }, resolve))
  while (!release) await h.tick(1)
  const waiting = Array.from({ length: MAX_WAITING }, (x, i) => ask(`fill:${i}`, ip))

  return () => {
    release()
    return Promise.all([held, ...waiting])
  }
}

let skin

// Every pixel is another colour, some of them see-through.
async function skinOf (width, height) {
  const image = new Jimp({ width, height, color: 0 })
  image.bitmap.data.forEach((x, i, data) => { data[i] = (i * 7919 >> 3) & 255 })
  return image.getBuffer('image/png')
}

async function store (name) {
  db.set(`mi:skin:${name}`, skin.toString('base64'))
  await db.sortedSetAdd('mi:skins', Date.now(), name)
}

const head = (name, style, size, ip) => new Promise((resolve, reject) => getHead(name, style, size, (err, buffer) => (err ? reject(err) : resolve(buffer)), ip))

// What the head route answers: {headers, body}.
const get = (name, size, ip) => new Promise(resolve => {
  let headers
  getHeadStyle('helmhead')({ params: { name, size }, ip }, {
    writeHead: (status, values) => { headers = values },
    end: body => resolve({ headers, body }),
  })
})

test.before(async () => {
  skin = await skinOf(64, 64)
})

test('one picture is drawn at a time, and the rest of the forum has turns between', async () => {
  let drawing = 0
  let most = 0
  let turns = 0
  let done = false
  const count = () => { turns++; if (!done) setImmediate(count) }

  const asked = Array.from({ length: 20 }, (x, i) => new Promise(resolve => drawInTurn(`one:${i}`, '192.0.2.1', next => {
    most = Math.max(most, ++drawing)
    // Holds up the thread, as a drawing does.
    const end = Date.now() + 2
    while (Date.now() < end);
    setImmediate(() => { drawing--; next() })
  }, resolve)))
  setImmediate(count)
  await Promise.all(asked)
  done = true

  assert.strictEqual(most, 1)
  assert.ok(turns >= 20, `${turns} turns`)
})

test('requests for the same picture share one drawing', async () => {
  order.length = 0
  const asked = [ask('same', '192.0.2.1'), ask('same', '192.0.2.1'), ask('same', '192.0.2.2')]
  assert.deepStrictEqual(await Promise.all(asked), ['same', 'same', 'same'])
  assert.deepStrictEqual(order, ['same'])

  await store('Shared')
  const [a, b] = await Promise.all([head('Shared', 'head', 64), head('Shared', 'head', 64)])
  assert.strictEqual(a, b, 'the very same buffer')
  assert.strictEqual(await head('Shared', 'head', 64), a, 'and it is kept')
})

test('visitors take turns, however many pictures one asks for', async () => {
  order.length = 0
  const many = Array.from({ length: 50 }, (x, i) => ask(`many:${i}`, '192.0.2.1'))
  // The last of the many is also asked for by the other visitor.
  const few = [ask('few:0', '192.0.2.2'), ask('many:49', '192.0.2.2')]
  await Promise.all([...many, ...few])

  assert.deepStrictEqual(order.slice(0, 4), ['many:0', 'few:0', 'many:1', 'many:49'])
  assert.strictEqual(order.length, 51)
})

test('a full queue refuses the visitor who waits for the most, and nobody else', async () => {
  const flood = results(Array.from({ length: MAX_WAITING + 100 }, (x, i) => ask(`flood:${i}`, '192.0.2.1')))
  const page = results(Array.from({ length: 100 }, (x, i) => ask(`page:${i}`, '192.0.2.2')))
  // Shared with the one who asks for too many, who loses it.
  const shared = ask(`flood:${MAX_WAITING - 1}`, '192.0.2.3')

  assert.ok((await page).every(status => status === 'fulfilled'))
  assert.strictEqual(await shared, `flood:${MAX_WAITING - 1}`)
  assert.strictEqual((await flood).filter(status => status === 'fulfilled').length, MAX_WAITING - 101)

  assert.strictEqual(await ask('after', '192.0.2.1'), 'after', 'there is room again')
})

test('the addresses of an IPv6 network are one visitor', async () => {
  const flood = results(Array.from({ length: MAX_WAITING + 10 }, (x, i) => ask(`six:${i}`, `2001:db8:1:2:${i.toString(16)}::1`)))
  assert.strictEqual((await flood).filter(status => status === 'rejected').length, 10)
})

test('a page of a hundred new players gets all its heads', async () => {
  const names = Array.from({ length: 100 }, (x, i) => `Page${i}`)
  await Promise.all(names.map(store))

  const answers = await Promise.all(names.map(name => get(name, '32', '192.0.2.1')))
  assert.ok(answers.every(({ headers, body }) => !headers['Cache-Control'] && body.length > 100))
})

test('a head that is refused is the default avatar, not to be kept', async () => {
  await store('Refused')
  await store('Before')
  const before = await head('Before', 'helmhead', 32)
  await db.sortedSetAdd('mi:skins', Date.now() + 1000, 'Before')

  const release = await fill('192.0.2.1')
  const { headers, body } = await get('Refused', '32', '192.0.2.1')
  assert.strictEqual(headers['Cache-Control'], 'no-store')
  assert.strictEqual(body.toString(), 'the default avatar')

  assert.strictEqual((await get('Before', '32', '192.0.2.1')).body, before, 'one drawn before is still shown')
  await release()

  assert.notStrictEqual((await get('Refused', '32', '192.0.2.1')).body.toString(), 'the default avatar')
})

test('a pocket player\'s face waits its turn, and being refused is not stored', async () => {
  await h.call((d, n) => Avatars.storePocketAvatar('Pocket', skin.toString('base64'), n))
  const face = () => new Promise((resolve, reject) => Avatars.getPocketAvatarBase('Pocket', (err, avatar) => (err ? reject(err) : resolve(avatar)), '192.0.2.1'))

  const release = await fill('192.0.2.1')
  await assert.rejects(face(), /Too many/)
  await release()

  const [a, b] = await Promise.all([face(), face()])
  assert.strictEqual(a, b)
  await h.tick()
  assert.strictEqual(await db.getObjectField('mi:pocketavatar:Pocket', 'avatar'), a.base)
})

// The pictures as they were drawn point by point: each pixel the average of
// 3x3 points, each point looked up in the skin.
function slowly (bitmap, style, size) {
  const at = (x, y) => {
    const i = (Math.floor(y * bitmap.width / 64) * bitmap.width + Math.floor(x * bitmap.width / 64)) * 4
    return [...bitmap.data.subarray(i, i + 4)]
  }
  const pixel = (x, y, hatX, hatY, u, v, light) => {
    const [i, j] = [Math.min(7, Math.floor(u * 8)), Math.min(7, Math.floor(v * 8))]
    let color = at(x + i, y + j)
    if (style !== 'head') {
      const hat = at(hatX + i, hatY + j)
      color = [0, 1, 2].map(c => Math.round(hat[c] * (hat[3] / 255) + color[c] * (1 - hat[3] / 255))).concat(255)
    }
    return [color[0] * light, color[1] * light, color[2] * light, color[3]]
  }
  const point = (x, y) => {
    if (style === 'helmavatar') return pixel(8, 8, 40, 8, x, y, 1)
    const hw = Math.sqrt(3) / 2
    const [dx, dy] = [x * 2 - 1, y * 2 - 1]
    const [tu, tw] = [(dx / hw - dy * 2) / 2, (-dy * 2 - dx / hw) / 2]
    if (tu >= 0 && tu < 1 && tw >= 0 && tw < 1) return pixel(8, 0, 40, 0, tu, 1 - tw, 0.94)
    const u = dx >= 0 ? dx / hw : (dx + hw) / hw
    const v = dx >= 0 ? dy + u / 2 : dy + (1 - u) / 2
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return null
    return dx >= 0 ? pixel(8, 8, 40, 8, u, v, 1) : pixel(0, 8, 32, 8, u, v, 0.76)
  }

  const data = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const sum = [0, 0, 0, 0]
    for (let s = 0; s < 9; s++) {
      const color = point((i % size + (s % 3 + 0.5) / 3) / size, (Math.floor(i / size) + (Math.floor(s / 3) + 0.5) / 3) / size)
      if (!color) continue
      for (let c = 0; c < 3; c++) sum[c] += color[c] * color[3]
      sum[3] += color[3]
    }
    if (sum[3]) data.set([...sum.slice(0, 3).map(c => Math.round(c / sum[3])), Math.round(sum[3] / 9)], i * 4)
  }
  return data
}

test('the pictures are those of the points looked up one by one', async () => {
  for (const [width, height] of [[64, 64], [64, 32], [128, 128]]) {
    const png = await skinOf(width, height)
    const { bitmap } = await Jimp.read(png)

    for (const style of STYLES) {
      // Where the points are depends on the size only.
      for (const size of width === 64 && height === 64 ? SIZES : [32]) {
        const drawn = await Jimp.read(await new Promise((resolve, reject) => render(png, style, size, (err, buffer) => (err ? reject(err) : resolve(buffer)))))
        assert.ok(drawn.bitmap.data.equals(slowly(bitmap, style, size)), `${style} at ${size} of a ${width}x${height} skin`)
      }
    }
  }
})

test('a drawing that fails at once does not hold up the next', async () => {
  const failing = new Promise((resolve, reject) => drawInTurn('throws', '192.0.2.1', () => { throw new Error('Broken.') }, err => (err ? reject(err) : resolve())))

  await assert.rejects(failing, /Broken/)
  assert.strictEqual(await ask('after', '192.0.2.1'), 'after')
})
