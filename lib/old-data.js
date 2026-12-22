// Data of the versions up to 0.8, put once in the form it has now. The forum
// can't use it as it is: on Redis and PostgreSQL a key of another type gives
// an error, so a server's status was refused, and a player's join. Nothing
// here changes data of a later version.

const { db } = require('./nodebb')
const { decodeEntities } = require('./utils')

const CLEANUP_KEY = 'mi:cleanup'
const BATCH = 500

async function inBatches (list, fn) {
  for (let i = 0; i < list.length; i += BATCH) await fn(list.slice(i, i + BATCH))
}

// The minutes of the graphs were a list, and are a sorted set. They are of a
// day at most, so they aren't kept.
async function removePingLists (sids) {
  for (const sid of sids) {
    const key = `mi:server:${sid}:pings`
    if (await db.type(key) === 'list') await db.delete(key)
  }
}

// The id of a name was text, and is a field. Pocket players' still are text.
async function removeNameTexts () {
  const keys = ((await db.scan({ match: 'mi:name:*' })) || []).filter(key => !key.startsWith('mi:name:pocket:'))

  await inBatches(keys, async batch => {
    const types = await Promise.all(batch.map(key => db.type(key)))
    const texts = batch.filter((key, i) => types[i] === 'string')
    if (texts.length) await db.deleteAll(texts)
  })
}

// Prefixes were stored as HTML, and are stored as the server sends them. The
// colours come back when the player joins.
async function convertPrefixes (ids) {
  await inBatches(ids, async batch => {
    const players = await db.getObjectsFields(batch.map(id => `yuuid:${id}`), ['prefix'])

    await Promise.all(players.map((player, i) => {
      const prefix = player && player.prefix
      if (typeof prefix !== 'string' || !/<span style="[^"]*">/.test(prefix)) return
      return db.setObjectField(`yuuid:${batch[i]}`, 'prefix', decodeEntities(prefix.replace(/<[^>]*>/g, '')))
    }))
  })
}

// Playtimes were counted in minutes for the forum, and are kept in
// milliseconds for each server. A player's were in a field and in a sorted
// set; a field that differs is one a later version stored. A forum with one
// server has its players' minutes on it.
async function convertPlaytimes (sids) {
  for (;;) {
    const minutes = await db.getSortedSetRangeWithScores('yuuid:playtime', 0, BATCH - 1)
    if (!minutes.length) return

    const stored = await db.getObjectsFields(minutes.map(({ value }) => `yuuid:${value}`), ['playtime'])
    const players = minutes
      .filter(({ score }, i) => score > 0 && stored[i] && Number(stored[i].playtime) === score)
      .map(({ value, score }) => ({ id: value, playtime: score * 60000 }))

    // Taken off first, so that no one's is counted twice if the forum stops.
    await db.sortedSetRemove('yuuid:playtime', minutes.map(({ value }) => value))

    await Promise.all(players.map(({ id, playtime }) => db.setObjectField(`yuuid:${id}`, 'playtime', playtime)))
    if (sids.length === 1 && players.length) {
      await db.sortedSetIncrByBulk(players.map(({ id, playtime }) => [`mi:server:${sids[0]}:players:playtime`, playtime, id]))
    }
  }
}

async function convertOldData () {
  if (parseInt(await db.getObjectField(CLEANUP_KEY, 'old-data'), 10) >= 1) return

  const sids = await db.getSortedSetRange('mi:servers', 0, -1)

  await removePingLists(sids)
  await removeNameTexts()

  const ids = ((await db.scan({ match: 'yuuid:*' })) || []).map(key => (/^yuuid:([0-9a-f]{32})$/.exec(key) || [])[1]).filter(Boolean)
  await convertPrefixes(ids)
  await convertPlaytimes(sids)

  await db.setObjectField(CLEANUP_KEY, 'old-data', 1)
}

module.exports = {
  convertOldData: next => { convertOldData().then(() => next(), next) },
}
