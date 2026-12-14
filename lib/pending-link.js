// A "/link" key opened by a visitor who was not signed in.
//
// The key is kept in the visitor's session, so that signing in or registering
// in the same browser brings them back to its confirmation page, even after
// they have looked at other pages or gone through the registration steps.

// How long a key a visitor opened is kept in their session. A key lasts
// 10 minutes, but someone whose registration waits for approval can come back
// later: they are then shown that the key has expired and how to get a new one.
const SESSION_TTL = 24 * 60 * 60 * 1000

const linkPath = key => `/m/link/${encodeURIComponent(key)}`

// GET /m/link/:key by a guest, with a key that works.
function rememberPendingLink (req, key) {
  req.session.miPendingLink = { key, at: Date.now() }
}

// The key has been used, or the signed-in user has reached its page.
function forgetPendingLink (req, key) {
  const pending = req.session && req.session.miPendingLink

  if (pending && (!key || pending.key === key)) delete req.session.miPendingLink
}

// Sends the user to their pending link after the sign in or registration.
// NodeBB redirects to req.session.returnTo when it is done.
function redirectToPendingLink (req) {
  const pending = req && req.session && req.session.miPendingLink

  if (!pending || !pending.key) return

  if (Date.now() - pending.at < SESSION_TTL) {
    req.session.returnTo = linkPath(pending.key)
  } else {
    delete req.session.miPendingLink
  }
}

// filter:login.check, before a local sign in.
async function onLoginCheck (data) {
  redirectToPendingLink(data.req)
  return data
}

// filter:register.check, before a registration. NodeBB reads
// req.session.returnTo when the registration is complete, after any
// interstitial steps.
async function onRegisterCheck (data) {
  redirectToPendingLink(data.req)
  return data
}

module.exports = {
  rememberPendingLink,
  forgetPendingLink,
  onLoginCheck,
  onRegisterCheck,
}
