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
const Settings = require.main.require('./src/settings')
const translator = require.main.require('./src/translator')
const User = require.main.require('./src/user')

const async = require.main.require('async')
const { Jimp, JimpMime } = require('jimp')
const nconf = require.main.require('nconf')

// NodeBB no longer ships the `request` module. This covers the subset of its
// callback API the plugin uses: ({url, json, encoding: null}, (err, response, body)).
const request = (options, callback) => {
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
  Settings,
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
