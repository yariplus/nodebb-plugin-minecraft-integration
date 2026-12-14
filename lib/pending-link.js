// A "/link" key opened by a visitor who was not signed in.
//
// The key is kept in the visitor's session, so that signing in or registering
// in the same browser brings them back to its confirmation page, even after
// they have looked at other pages or gone through the registration steps.
//
// The visitor's IP address is also noted, for the case where they sign in
// from another browser on the same network. Many players can share one
// address, so the address never leads to a key, a player or a link: it only
// leads to a page that says a link was started and how to finish it.

const { db, nconf } = require('./nodebb')

const helpers = require.main.require('./src/controllers/helpers')

// How long a key a visitor opened is kept in their session. A key lasts
// 10 minutes, but someone whose registration waits for approval can come back
// later: they are then shown that the key has expired and how to get a new one.
const SESSION_TTL = 24 * 60 * 60 * 1000

const ipKey = ip => `mi:linkvisits:ip:${ip}`
const linkPath = key => `/m/link/${encodeURIComponent(key)}`
const HINT_PATH = '/m/link'

const keyExists = key => db.exists(`mi:playerkey:${key}`)

// GET /m/link/:key by a guest, with a key that works.
async function rememberPendingLink (req, key, expirySeconds) {
  req.session.miPendingLink = { key, at: Date.now() }

  if (!req.ip) return

  await db.sortedSetAdd(ipKey(req.ip), Date.now() + expirySeconds * 1000, key)
  await db.expire(ipKey(req.ip), expirySeconds)
}

// The key has been used, or the signed-in user has reached its page.
async function forgetPendingLink (req, key) {
  const pending = req.session && req.session.miPendingLink

  if (pending && (!key || pending.key === key)) delete req.session.miPendingLink

  if (key && req.ip) await db.sortedSetRemove(ipKey(req.ip), key)
}

// Whether a guest on this address opened a key that still works.
async function hasLinkFromAddress (ip) {
  if (!ip) return false

  const keys = await db.getSortedSetRangeByScore(ipKey(ip), 0, 50, Date.now(), '+inf')

  for (const key of keys) {
    if (await keyExists(key)) return true
  }

  return false
}

// Where to send someone who has just signed in or registered, or null to
// leave NodeBB's own destination alone.
async function getPendingLinkPath (req) {
  const pending = req.session && req.session.miPendingLink

  if (pending && pending.key) {
    if (Date.now() - pending.at < SESSION_TTL) {
      if (req.ip) await db.sortedSetRemove(ipKey(req.ip), pending.key)
      return linkPath(pending.key)
    }

    delete req.session.miPendingLink
  }

  if (await hasLinkFromAddress(req.ip)) return HINT_PATH

  return null
}

// Sends the user to their pending link after the sign in or registration.
// NodeBB redirects to req.session.returnTo when it is done.
async function redirectToPendingLink (req) {
  if (!req || !req.session) return

  const path = await getPendingLinkPath(req)

  if (!path) return

  const relativePath = nconf.get('relative_path')
  const current = (req.session.returnTo || '').replace(new RegExp(`^${relativePath}`), '')

  if (path === HINT_PATH) {
    // The hint page offers to carry on to where the user was going. A failed
    // password attempt runs this again, so do not save the hint page itself.
    if (current !== HINT_PATH) req.session.miLinkHintNext = helpers.normalizeReturnToPath(current) || '/'
  }

  req.session.returnTo = path
}

// filter:login.check, before a local sign in.
async function onLoginCheck (data) {
  await redirectToPendingLink(data.req)
  return data
}

// filter:register.check, before a registration. NodeBB reads
// req.session.returnTo when the registration is complete, after any
// interstitial steps.
async function onRegisterCheck (data) {
  await redirectToPendingLink(data.req)
  return data
}

module.exports = {
  HINT_PATH,
  rememberPendingLink,
  forgetPendingLink,
  onLoginCheck,
  onRegisterCheck,
}
