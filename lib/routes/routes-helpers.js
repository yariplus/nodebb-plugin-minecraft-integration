const { db, SocketIO, SocketPlugins } = require('../nodebb')

const { trimUUID } = require('../utils')

const Config = require('../config')

const Middleware = require('../middleware')

// NodeBB's route helpers add the middleware every forum page and API route
// needs: the IP blacklist, maintenance mode, bans, API tokens, unfinished
// registrations, plugin hooks and page views.
const routeHelpers = require.main.require('./src/routes/helpers')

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

  // The forum doesn't listen for connections yet.
  if (SocketIO.server && typeof SocketIO.server.on === 'function') SocketIO.server.on('connection', Middleware.noteArrivals)
}

// A page and its /api route: route, [middlewares], controller.
const setupPage = (route, middlewares, controller) => routeHelpers.setupPageRoute(router, route, middlewares, controller)

// NodeBB checks who may open pages under /admin: administrators, and staff with
// the admin privilege that covers the page.
function addAdminRoute (route, controller) {
  routeHelpers.setupAdminPageRoute(router, route, [], controller)
}

function addServerPageRoute (route, controller) {
  prefixes.forEach(prefix => {
    setupPage(`/${prefix}/${route}`, [], controller)
    setupPage(`/${prefix}/sid/:sid/${route}`, [], controller)
    setupPage(`/${prefix}/server/:slug/${route}`, [Middleware.sidFromSlug], controller)
  })
}

// middlewares: optional, run before the controller.
function addPageRoute (route, middlewares, controller) {
  if (!controller) [middlewares, controller] = [[], middlewares]

  prefixes.forEach(prefix => setupPage(`/${prefix}/${route}`, middlewares, controller))
}

// A form posted by a logged-in user's browser, with a CSRF token.
// The same checks as a page, then the CSRF token.
function addFormRoute (route, controller) {
  const middlewares = [
    nbbMiddleware.applyBlacklist,
    nbbMiddleware.authenticateRequest,
    nbbMiddleware.redirectToHomeIfBanned,
    nbbMiddleware.maintenanceMode,
    nbbMiddleware.registrationComplete,
    nbbMiddleware.applyCSRF,
    nbbMiddleware.pluginHooks,
  ]

  prefixes.forEach(prefix => router.post(`/${prefix}/${route}`, middlewares, routeHelpers.tryRoute(controller)))
}

// Data only, under /api. middlewares: optional, run before the controller.
function addAPIRoute (route, middlewares, controller) {
  if (!controller) [middlewares, controller] = [[], middlewares]

  prefixes.forEach(prefix => routeHelpers.setupApiRoute(router, 'get', `/api/${prefix}/${route}`, middlewares, controller))
}

// An API route for one server, by its id or its slug.
function addServerAPIRoute (route, controller) {
  prefixes.forEach(prefix => {
    routeHelpers.setupApiRoute(router, 'get', `/api/${prefix}/sid/:sid/${route}`, [], controller)
    routeHelpers.setupApiRoute(router, 'get', `/api/${prefix}/server/:slug/${route}`, [Middleware.sidFromSlug], controller)
  })
}

function addReadRoute (route, name, controller) {
  addSocketRoute(name, controller)
  addAPIRoute(route, (req, res) => controller({ ...req.params }, (err, data) => res.json(err || data)))
}

function addSocketRoute (name, controller) {
  SocketPlugins.MinecraftIntegration[name] = (socket, data, next) => controller({...data, socket}, next)
}

// Lets through those who may view the forum's users, as the user list and
// profiles do. For routes that show who is linked to whom.
const canViewUsers = (req, res, next) => nbbMiddleware.canViewUsers(req, res, next)

// A tab of a user's profile. As with the forum's own tabs, the profile is
// shown only to those who may view users, and its data is in
// res.locals.userData.
function addProfileRoute (route, controller) {
  setupPage(`/user/:userslug/${route}`, [nbbMiddleware.exposeUid, nbbMiddleware.canViewUsers, nbbMiddleware.buildAccountData], controller)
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

  // Not through setupApiRoute: the Minecraft server sends no session or
  // token, and NodeBB would then ask for a CSRF token. The API key is its
  // login. Blacklisted IPs are still turned away.
  prefixes.forEach(prefix => router.post(`/api/${prefix}/${route}`, nbbMiddleware.applyBlacklist, Middleware.writeAPI, _controller))
}

function addWriteSocketRoute (name, method) {
  Middleware.writeEvents.add(`plugins.MinecraftIntegration.${name}`)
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
  addAPIRoute,
  addReadRoute,
  addServerAPIRoute,
  addSocketRoute,
  addProfileRoute,
  canViewUsers,
  addWriteRoute,
  addWriteAPIRoute,
  addWriteSocketRoute,
}
