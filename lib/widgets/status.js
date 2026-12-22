const { ensureServerAvatars } = require('../avatars')
const { mapUri, baseUri } = require('./map')

function render (data, next) {
  data.showPlayerCount = data.showPlayerCount == 'on' ? true : false
  data.showAvatars = data.showAvatars == 'on' ? true : false
  data.showMOTD = data.showMOTD == 'on' ? true : false
  data.hidePluginList = data.hidePluginList == 'on' ? true : false
  data.pocket = data.pocket ? 'pocket' : ''

  data.showVersion = !!data.version && data.version !== 'unknown'

  // The servers behind a proxy. The template escapes their names.
  data.servers = data.servers || []
  // Extra rows set on the widget, one a line, "Label | Text". %name% in
  // either is replaced by the placeholder of that name the server sent, or
  // left out if it sent none. The template escapes both.
  // The page fills them in again with each status, from what was written.
  const values = data.placeholders || {}
  const PLACEHOLDER = /%([a-z0-9_.:-]{1,64})%/i
  const fill = text => text.replace(/%([a-z0-9_.:-]{1,64})%/gi, (match, name) => (Object.prototype.hasOwnProperty.call(values, name) ? values[name] : ''))

  data.customafterstatus = String(data.extraRows || '').split(/\r?\n/)
    .map(line => line.split('|'))
    .filter(parts => parts.length > 1 && parts[0].trim())
    .slice(0, 20)
    .map(parts => [parts[0].trim(), parts.slice(1).join('|').trim()])
    .map(([label, text]) => ({
      label: fill(label),
      text: fill(text),
      labelFrom: PLACEHOLDER.test(label) ? label : '',
      textFrom: PLACEHOLDER.test(text) ? text : '',
    }))

  // Without the icon, status updates have nowhere to show the list either.
  if (data.hidePluginList) {
    data.pluginList = []
    data.hasPlugins = false
  }

  // The mini map under the status, and a link to the full map.
  data.mapshow = data.mapshow == 'on' ? true : false
  data.mapshowlarge = data.mapshowlarge == 'on' ? true : false
  data.uri = mapUri(data)
  data.fullMapUri = baseUri(data)

  // Pocket avatars are sent by the Minecraft server, not fetched.
  if (!data.showAvatars || data.pocket) return next(null, data)

  ensureServerAvatars(data.sid, (data.players || []).map(player => player.name))

  next(null, data)
}

module.exports = { render }
