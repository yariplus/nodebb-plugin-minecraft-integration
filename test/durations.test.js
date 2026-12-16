// Playtimes shown on the top players widgets, in whole minutes.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { parseMillisecondsDuration, parseMinutesDuration } = h.load('lib/utils')

test('rounds playtimes to whole minutes', () => {
  assert.strictEqual(parseMillisecondsDuration(2800000), '47 minutes')
  assert.strictEqual(parseMillisecondsDuration(18780000 + 20000), '5 hours, 13 minutes')
  assert.strictEqual(parseMillisecondsDuration(60000 * 60 * 24 + 1500), '1 day')
  assert.strictEqual(parseMinutesDuration(12.6666), '13 minutes')
})
