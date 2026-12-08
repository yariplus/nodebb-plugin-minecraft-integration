export const accountHelpers = require.main.require('./src/controllers/accounts/helpers')
export const db = require.main.require('./src/database')
export const Groups = require.main.require('./src/groups')
export const Meta = require.main.require('./src/meta')
export const Password = require.main.require('./src/password')
export const Plugins = require.main.require('./src/plugins')
export const pubsub = require.main.require('./src/pubsub')
export const SocketAdmin = require.main.require('./src/socket.io/admin')
export const SocketIO = require.main.require('./src/socket.io')
export const SocketPlugins = require.main.require('./src/socket.io/plugins')
export const Settings = require.main.require('./src/settings')
export const translator = require.main.require('./src/translator')
export const User = require.main.require('./src/user')

export const async = require.main.require('async')
export const jimp = require('jimp')
export const nconf = require.main.require('nconf')

// NodeBB no longer ships the `request` module. This covers the subset of its
// callback API the plugin uses: ({url, json, encoding: null}, (err, response, body)).
export const request = (options, callback) => {
  fetch(options.url, { signal: AbortSignal.timeout(10000) }).then(async response => {
    let body
    if (options.encoding === null) {
      body = Buffer.from(await response.arrayBuffer())
    } else {
      body = await response.text()
      if (options.json) { try { body = JSON.parse(body) } catch (e) {} }
    }
    return { response: { statusCode: response.status }, body }
  }).then(({ response, body }) => callback(null, response, body), err => callback(err))
}

export const validator = require.main.require('validator')
export const winston = require.main.require('winston')
