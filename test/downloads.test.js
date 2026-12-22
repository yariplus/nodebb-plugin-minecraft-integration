// Downloads of avatars and skins (#211): https only, redirects only on the
// same host, a size limit, and no Mojang lookup for sources by name.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { request } = h.load('lib/nodebb')
const Avatars = h.load('lib/avatars')

const get = options => new Promise(resolve => request(options, (err, response, body) => resolve({ err, response, body })))

// A fetch that answers from a table of url: {status, headers, body}.
let answers = {}
const fetched = []
global.fetch = async (url, options) => {
  url = String(url)
  fetched.push({ url, redirect: options && options.redirect })
  const answer = answers[url]
  if (!answer) throw new Error(`No answer for ${url}`)
  const body = Buffer.from(answer.body || '')
  return {
    status: answer.status || 200,
    headers: { get: name => (answer.headers || {})[name.toLowerCase()] || null },
    body: new Blob([body]).stream(),
  }
}

test('plain http is not fetched', async () => {
  const { err } = await get({ url: 'http://example.com/a.png', encoding: null })
  assert.match(err.message, /https/)
})

test('a redirect is followed on the same host only', async () => {
  answers = {
    'https://cdn.example/a': { status: 302, headers: { location: '/b' } },
    'https://cdn.example/b': { body: 'ok' },
    'https://cdn.example/c': { status: 302, headers: { location: 'https://elsewhere.example/c' } },
  }

  const same = await get({ url: 'https://cdn.example/a' })
  assert.strictEqual(same.err, null)
  assert.strictEqual(same.body, 'ok')
  assert(fetched.every(f => f.redirect === 'manual'))

  // Cravatar's pictures of 32 pixels: https is used whatever it says.
  answers['https://cdn.example/d'] = { status: 301, headers: { location: 'http://cdn.example/b' } }
  answers['https://cdn.example/e'] = { status: 301, headers: { location: 'http://cdn.example:8080/b' } }
  assert.strictEqual((await get({ url: 'https://cdn.example/d' })).body, 'ok')
  assert.match((await get({ url: 'https://cdn.example/e' })).err.message, /https/)

  const other = await get({ url: 'https://cdn.example/c' })
  assert.match(other.err.message, /another host/)
})

test('a body over the limit is not read', async () => {
  answers = {
    'https://cdn.example/big': { body: 'x'.repeat(2000) },
    'https://cdn.example/big-said': { body: 'x', headers: { 'content-length': '99999999' } },
  }

  assert.match((await get({ url: 'https://cdn.example/big', maxBytes: 1000 })).err.message, /larger/)
  assert.match((await get({ url: 'https://cdn.example/big-said' })).err.message, /larger/)
  assert.strictEqual((await get({ url: 'https://cdn.example/big', maxBytes: 4000 })).body.length, 2000)
})

test('a PNG too large to decode is refused', async () => {
  const png = (width, height) => {
    const buffer = Buffer.alloc(33)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer)
    buffer.writeUInt32BE(13, 8)
    buffer.write('IHDR', 12)
    buffer.writeUInt32BE(width, 16)
    buffer.writeUInt32BE(height, 20)
    return buffer
  }

  assert.deepStrictEqual(Avatars.pngSize(png(64, 64)), { width: 64, height: 64 })
  assert.match((await new Promise(resolve => Avatars.checkPicture(png(20000, 20000), resolve))).message, /too large/)
  assert.strictEqual(await new Promise(resolve => Avatars.checkPicture(png(64, 64), resolve)), undefined)

  // Other formats are not decoded: their headers can say they are huge too.
  const bmp = Buffer.alloc(54)
  bmp.write('BM')
  bmp.writeInt32LE(20000, 18)
  bmp.writeInt32LE(20000, 22)
  assert.match((await new Promise(resolve => Avatars.checkPicture(bmp, resolve))).message, /Not a PNG/)
})

test('an avatar from a source by name does not ask Mojang for the id', async () => {
  h.settings.avatarCDN = 'minotar'
  fetched.length = 0

  // Any small PNG will do: a source without a transform is stored as sent.
  const png = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png)
  png.writeUInt32BE(13, 8)
  png.write('IHDR', 12)
  png.writeUInt32BE(32, 16)
  png.writeUInt32BE(32, 20)
  global.fetch = async url => {
    fetched.push({ url: String(url) })
    return { status: 200, headers: { get: () => null }, body: new Blob([png]).stream() }
  }

  // A player a server reported, so the fetch is not limited.
  h.db.setObject('mi:players:seen:byname', { steve_: 'a'.repeat(32) })
  h.db.sortedSetAdd('mi:players:seen', Date.now(), 'a'.repeat(32))
  await h.tick()

  Avatars.ensureAvatars(['Steve_'])
  await h.tick(100)

  assert.strictEqual(fetched.length, 1)
  assert(fetched.every(f => f.url.startsWith('https://minotar.net/')), fetched.map(f => f.url).join('\n'))
})
