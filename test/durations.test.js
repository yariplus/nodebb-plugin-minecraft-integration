// Playtimes shown on the top players widgets, in whole minutes.
const test = require('node:test')
const assert = require('node:assert')
const h = require('./helpers/harness')()

const { parseMillisecondsDuration, parseMinutesDuration, formatPlaytime } = h.load('lib/utils')

test('rounds playtimes to whole minutes', () => {
  assert.strictEqual(parseMillisecondsDuration(2800000), '47 minutes')
  assert.strictEqual(parseMillisecondsDuration(18780000 + 20000), '5 hours, 13 minutes')
  assert.strictEqual(parseMillisecondsDuration(60000 * 60 * 24 + 1500), '1 day')
  assert.strictEqual(parseMinutesDuration(12.6666), '13 minutes')
})

test('writes playtimes in the visitor\'s language, and shorter where there is little room', () => {
  const time = ((21 * 24 + 7) * 60 + 12) * 60000
  assert.strictEqual(formatPlaytime(time, 'en-GB'), '21 days, 7 hours, 12 minutes')
  assert.strictEqual(formatPlaytime(time, 'de'), '21 Tage, 7 Stunden, 12 Minuten')
  assert.strictEqual(formatPlaytime(time, 'pt-BR'), '21 dias, 7 horas, 12 minutos')
  assert.strictEqual(formatPlaytime(time, 'nb'), '21 dager, 7 timer, 12 minutter')
  assert.strictEqual(formatPlaytime(time, 'nn-NO'), '21 dagar, 7 timar, 12 minutt')
  assert.strictEqual(formatPlaytime(time, 'tlh'), '21 days, 7 hours, 12 minutes')

  assert.strictEqual(formatPlaytime(time, 'en-US', true), '21d 7h')
  assert.strictEqual(formatPlaytime(42 * 60000, undefined, true), '42m')
  assert.strictEqual(formatPlaytime(time, 'de', true), '21 Tage')
})
