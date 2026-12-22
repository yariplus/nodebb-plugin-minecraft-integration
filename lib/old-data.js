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
//
// The minutes and what they become are in several keys, and the forum can be
// stopped between any two writes. So each batch is stored first, as the
// values it ends with, and written again if it is still there at the start.
// By then the players may have played on, or been deleted: a playtime only
// grows, so the larger one is kept.
const PLAYTIME_BATCH = 'mi:cleanup:playtimes'

async function writePlaytimes ({ ids, players, key, totals }) {
  await db.sortedSetRemove('yuuid:playtime', ids)

  if (players.length) {
    const stored = await db.getObjectsFields(players.map(({ id }) => `yuuid:${id}`), ['playtime'])
    const before = key ? await db.sortedSetScores(key, players.map(({ id }) => id)) : []
    const kept = players
      .map(({ id, playtime }, i) => ({
        id,
        stored: stored[i] && stored[i].playtime,
        playtime: Math.max(playtime, Number(stored[i] && stored[i].playtime) || 0),
        total: Math.max(totals[i], Number(before[i]) || 0),
      }))
      .filter(player => player.stored !== null && player.stored !== undefined)

    await Promise.all(kept.map(({ id, playtime }) => db.setObjectField(`yuuid:${id}`, 'playtime', playtime)))
    if (key && kept.length) await db.sortedSetAdd(key, kept.map(({ total }) => total), kept.map(({ id }) => id))
  }

  await db.delete(PLAYTIME_BATCH)
}

async function convertPlaytimes (sids) {
  const unfinished = await db.get(PLAYTIME_BATCH)
  if (unfinished) await writePlaytimes(JSON.parse(unfinished))

  for (;;) {
    const minutes = await db.getSortedSetRangeWithScores('yuuid:playtime', 0, BATCH - 1)
    if (!minutes.length) return

    const stored = await db.getObjectsFields(minutes.map(({ value }) => `yuuid:${value}`), ['playtime'])
    const players = minutes
      .filter(({ score }, i) => score > 0 && stored[i] && Number(stored[i].playtime) === score)
      .map(({ value, score }) => ({ id: value, playtime: score * 60000 }))

    const key = sids.length === 1 ? `mi:server:${sids[0]}:players:playtime` : null
    const before = key && players.length ? await db.sortedSetScores(key, players.map(({ id }) => id)) : []
    const batch = {
      ids: minutes.map(({ value }) => value),
      players,
      key,
      totals: players.map(({ playtime }, i) => playtime + (Number(before[i]) || 0)),
    }

    await db.set(PLAYTIME_BATCH, JSON.stringify(batch))
    await writePlaytimes(batch)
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
