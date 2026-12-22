const accountHelpers = require.main.require('./src/controllers/accounts/helpers')
const db = require.main.require('./src/database')
const Groups = require.main.require('./src/groups')
const Meta = require.main.require('./src/meta')
const Password = require.main.require('./src/password')
const Plugins = require.main.require('./src/plugins')
const pubsub = require.main.require('./src/pubsub')
const SocketAdmin = require.main.require('./src/socket.io/admin')
const SocketIO = require.main.require('./src/socket.io')
const SocketPlugins = require.main.require('./src/socket.io/plugins')
const translator = require.main.require('./src/translator')
const User = require.main.require('./src/user')

const async = require.main.require('async')
const { Jimp, JimpMime } = require('jimp')
const nconf = require.main.require('nconf')

// NodeBB no longer ships the `request` module. This covers the subset of its
// callback API the plugin uses: ({url, json, encoding: null}, (err, response, body)).
//
// Only https is used, and a redirect is followed only on the same host, with
// https whatever it says, at most MAX_REDIRECTS times. A body larger than maxBytes (256 KB
// unless given) is not read: the request fails.
const MAX_RESPONSE_BYTES = 256 * 1024
const MAX_REDIRECTS = 3

async function readBody (response, max) {
  const length = parseInt(response.headers.get('content-length'), 10)

  if (length > max) throw new Error(`The response is larger than ${max} bytes.`)
  if (!response.body) return Buffer.alloc(0)

  const reader = response.body.getReader()
  const chunks = []
  let size = 0

  for (;;) {
    const { done, value } = await reader.read()

    if (done) break

    size += value.length

    if (size > max) {
      reader.cancel().catch(() => {})
      throw new Error(`The response is larger than ${max} bytes.`)
    }

    chunks.push(Buffer.from(value))
  }

  return Buffer.concat(chunks)
}

async function fetchFollowingSameHost (url, signal) {
  let current = new URL(url)

  for (let redirects = 0; ; redirects++) {
    if (current.protocol !== 'https:') throw new Error(`Not an https URL: ${current.origin}`)

    const response = await fetch(current, { signal, redirect: 'manual' })

    if (response.status < 300 || response.status >= 400 || response.status === 304) return response

    const location = response.headers.get('location')
    if (response.body) response.body.cancel().catch(() => {})

    if (!location || redirects >= MAX_REDIRECTS) throw new Error(`Too many redirects from ${url}`)

    const next = new URL(location, current)

    if (next.hostname !== current.hostname) throw new Error(`Redirected to another host: ${next.hostname}`)

    // Cravatar gives the address of its pictures of 32 pixels with http.
    if (next.protocol === 'http:' && !next.port) next.protocol = 'https:'

    current = next
  }
}

const request = (options, callback) => {
  const max = options.maxBytes || MAX_RESPONSE_BYTES

  fetchFollowingSameHost(options.url, AbortSignal.timeout(10000)).then(async response => {
    const raw = await readBody(response, max)
    let body

    if (options.encoding === null) {
      body = raw
    } else {
      body = raw.toString('utf8')
      if (options.json) { try { body = JSON.parse(body) } catch (e) {} }
    }

    return { response: { statusCode: response.status }, body }
  }).then(({ response, body }) => callback(null, response, body), err => callback(err))
}

const validator = require.main.require('validator')
const winston = require.main.require('winston')

module.exports = {
  accountHelpers,
  db,
  Groups,
  Meta,
  Password,
  Plugins,
  pubsub,
  SocketAdmin,
  SocketIO,
  SocketPlugins,
  translator,
  User,
  async,
  Jimp,
  JimpMime,
  nconf,
  request,
  validator,
  winston,
}
