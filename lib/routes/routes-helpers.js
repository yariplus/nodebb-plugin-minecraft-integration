const { db, SocketPlugins } = require('../nodebb')

const { trimUUID } = require('../utils')

const Config = require('../config')

const Middleware = require('../middleware')

let app, nbbMiddleware, router

// TODO: Settings for custom url prefixes.
let prefixes = [ 'm', 'mc', 'minecraft', 'minecraft-integration' ]

function init (_app, _nbbMiddleware, _router) {
  // Add local vars
  app = _app
  nbbMiddleware = _nbbMiddleware
  router = _router

  // Initialize socket namespace
  SocketPlugins.MinecraftIntegration = { }
}

function addAdminRoute (route, controller) {
  router.get(route, nbbMiddleware.admin.buildHeader, controller)
  router.get(`/api${route}`, controller)
}

function addServerPageRoute (route, controller) {
  prefixes.forEach(prefix => router.get(`/${prefix}/${route}`, nbbMiddleware.buildHeader, controller))
  prefixes.forEach(prefix => router.get(`/${prefix}/sid/:sid/${route}`, nbbMiddleware.buildHeader, controller))
  prefixes.forEach(prefix => router.get(`/${prefix}/server/:slug/${route}`, Middleware.sidFromSlug, nbbMiddleware.buildHeader, controller))
  prefixes.forEach(prefix => router.get(`/api/${prefix}/${route}`, controller))
  prefixes.forEach(prefix => router.get(`/api/${prefix}/sid/:sid/${route}`, controller))
  prefixes.forEach(prefix => router.get(`/api/${prefix}/server/:slug/${route}`, Middleware.sidFromSlug, controller))
}

function addPageRoute (route, controller) {
  prefixes.forEach(prefix => router.get(`/${prefix}/${route}`, nbbMiddleware.buildHeader, controller))
  prefixes.forEach(prefix => router.get(`/api/${prefix}/${route}`, controller))
}

// A form posted by a logged-in user's browser, with a CSRF token.
const addFormRoute = (route, controller) => prefixes.forEach(prefix => router.post(`/${prefix}/${route}`, nbbMiddleware.applyCSRF, controller))

const addGetRoute = (route, controller) => prefixes.forEach(prefix => router.get(`/${prefix}/${route}`, controller))
const addAPIRoute = (route, controller) => prefixes.forEach(prefix => router.get(`/api/${prefix}/${route}`, controller))

// An API route for one server, by its id or its slug.
function addServerAPIRoute (route, controller) {
  prefixes.forEach(prefix => router.get(`/api/${prefix}/sid/:sid/${route}`, controller))
  prefixes.forEach(prefix => router.get(`/api/${prefix}/server/:slug/${route}`, Middleware.sidFromSlug, controller))
}

function addReadRoute (route, name, controller) {
  addSocketRoute(name, controller)

  const _controller = (req, res) => {
    for (let param in req.params) req.body[param] = req.params[param]

    controller(req.body, (err, data) => res.json(err || data))
  }

  addAPIRoute(route, _controller)
}

function addSocketRoute (name, controller) {
  SocketPlugins.MinecraftIntegration[name] = (socket, data, next) => controller({...data, socket}, next)
}

function addProfileRoute (route, controller) {
    router.get(`/user/:userslug/${route}`, nbbMiddleware.buildHeader, controller)
    router.get(`/api/user/:userslug/${route}`, controller)
}

function addWriteRoute (route, name, controller) {
  addWriteAPIRoute(route, controller)
  addWriteSocketRoute(name, controller)
}

function addWriteAPIRoute (route, controller) {
  let _controller = (req, res) => {
    // The server is the one the key belongs to, whatever the path says.
    for (let param in req.params) if (param !== 'sid') req.body[param] = req.params[param]

    controller(req.body, (err, data) => {
      if (err) return res.status(400).json({ error: err.message })

      res.json(data === undefined ? {} : data)
    })
  }

  prefixes.forEach(prefix => router.post(`/api/${prefix}/${route}`, Middleware.writeAPI, _controller))
}

function addWriteSocketRoute (name, method) {
  SocketPlugins.MinecraftIntegration[name] = function (socket, data, next) {
    Middleware.writeSocket.call({method}, socket, data, next)
  }
}

module.exports = {
  init,
  addAdminRoute,
  addServerPageRoute,
  addPageRoute,
  addFormRoute,
  addGetRoute,
  addAPIRoute,
  addServerAPIRoute,
  addReadRoute,
  addSocketRoute,
  addProfileRoute,
  addWriteRoute,
  addWriteAPIRoute,
  addWriteSocketRoute,
}
