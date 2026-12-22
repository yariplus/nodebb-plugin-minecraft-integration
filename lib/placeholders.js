// Placeholders in posts.
//
// `%mi:name%` in a post shows the value of the placeholder `name` that server
// 0 sent with its status (from PlaceholderAPI or similar), and
// `%mi:1:name%` the one server 1 sent. The value is filled in when the post
// is parsed, and the page puts in the newest value when it is shown and
// whenever the server's status comes, since parsed posts are cached.
//
// The hook runs after the markdown plugin's and before those of the default
// priority. The link preview plugin is one of them: when a preview arrives
// later, it stores the post again as it was given to it.

const { async } = require('./nodebb')
const { getServerStatus } = require('./servers')
const { escapeHTML } = require('./utils')

// The names the status controller accepts: see docs/API.md.
const PLACEHOLDER = /%mi:(?:(\d{1,4}):)?([a-z0-9_.:-]{1,64}?)%/gi
const MAX_SERVERS = 10
const MAX_IN_POST = 100

// The placeholder values each server last sent: {sid: {name: value}}.
function getPlaceholders (sids, next) {
  sids = [...new Set((Array.isArray(sids) ? sids : []).map(sid => parseInt(sid, 10)).filter(sid => sid >= 0))].slice(0, MAX_SERVERS)

  if (!sids.length) return next(null, {})

  // As the status events have them: with those of the servers behind a proxy,
  // and none of a server that is disabled or was deleted.
  async.map(sids, (sid, next) => getServerStatus(sid, (err, status) => {
    if (err && !err.noServer) return next(err)
    next(null, status && !status.disabled && !Array.isArray(status.placeholders) ? status.placeholders : {})
  }), (err, values) => next(err, err ? null : Object.fromEntries(sids.map((sid, i) => [sid, values[i]]))))
}

// Calls fn on each piece of text in the HTML that is not inside a tag, a
// code block or inline code, and puts back what it returns.
function mapText (html, fn) {
  let code = 0

  return html.split(/(<[^>]*>)/).map(part => {
    if (part[0] === '<') {
      const tag = part.match(/^<(\/?)(code|pre)\b/i)
      if (tag) code = Math.max(0, code + (tag[1] ? -1 : 1))
      return part
    }

    return code ? part : fn(part)
  }).join('')
}

function findPlaceholders (html) {
  const found = []

  mapText(html, text => {
    text.replace(PLACEHOLDER, (match, sid, name) => found.push(parseInt(sid || '0', 10)))
    return text
  })

  return found
}

// The HTML of a parsed post, with each placeholder made a span holding its
// value, or with only the values for a post that isn't shown on this forum's
// pages, such as one sent to other forums.
function replacePlaceholders (html, values, onlyValues) {
  let count = 0

  return mapText(html, text => text.replace(PLACEHOLDER, (match, sid, name) => {
    if (++count > MAX_IN_POST) return match

    sid = parseInt(sid || '0', 10)

    const value = values[sid] && Object.prototype.hasOwnProperty.call(values[sid], name) ? String(values[sid][name]) : ''

    if (onlyValues) return escapeHTML(value)

    return `<span class="mi-placeholder" data-mi-sid="${sid}" data-mi-name="${escapeHTML(name)}">${escapeHTML(value)}</span>`
  }))
}

// filter:parse.post
function parsePost (data, next) {
  const html = data && data.postData && data.postData.content

  if (typeof html !== 'string' || html.indexOf('%mi:') === -1) return next(null, data)

  getPlaceholders(findPlaceholders(html), (err, values) => {
    if (err) return next(null, data)

    data.postData.content = replacePlaceholders(html, values, !!data.type && data.type !== 'default')
    next(null, data)
  })
}

// The getPlaceholders socket call: {sids}.
function getPlaceholdersSocket (data, next) {
  getPlaceholders(data && data.sids, next)
}

module.exports = { parsePost, getPlaceholders, getPlaceholdersSocket, replacePlaceholders, findPlaceholders }
