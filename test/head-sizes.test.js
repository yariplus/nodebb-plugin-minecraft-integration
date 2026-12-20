// The head styles are drawn at a few fixed sizes only (#209).
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { pickSize, SIZES } = h.load('lib/skins')

test('sizes are snapped to the next fixed size up', () => {
  assert.strictEqual(pickSize(8), 16)
  assert.strictEqual(pickSize(16), 16)
  assert.strictEqual(pickSize(17), 24)
  assert.strictEqual(pickSize(64), 64)
  assert.strictEqual(pickSize(65), 128)
  assert.strictEqual(pickSize(512), 256)
  assert.strictEqual(pickSize('9999'), 256)
  assert.strictEqual(pickSize('x'), 16)
})

test('every size asked for is one of a few', () => {
  const drawn = new Set()
  for (let size = 0; size <= 1024; size++) drawn.add(pickSize(size))

  assert.deepStrictEqual([...drawn].sort((a, b) => a - b), SIZES)
})
