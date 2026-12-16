const { ensureServerAvatars } = require('../avatars')

function render (data, next) {
  data.showPlayerCount = data.showPlayerCount == 'on' ? true : false
  data.showAvatars = data.showAvatars == 'on' ? true : false
  data.showMOTD = data.showMOTD == 'on' ? true : false
  data.hidePluginList = data.hidePluginList == 'on' ? true : false
  data.showIP = data.showIP == 'on' ? true : false
  data.showModalMap = data.showModalMap == 'on' ? true : false
  data.pocket = data.pocket ? 'pocket' : ''

  data.showVersion = data.version ? true : false

  // The servers behind a proxy. The template escapes their names.
  data.servers = data.servers || []
  // Extra rows set on the widget, one a line, "Label | Text". %name% in
  // either is replaced by the placeholder of that name the server sent, or
  // left out if it sent none. The template escapes both.
  const values = data.placeholders || {}
  const fill = text => text.replace(/%([a-z0-9_.:-]{1,64})%/gi, (match, name) => (Object.prototype.hasOwnProperty.call(values, name) ? values[name] : ''))

  data.customafterstatus = String(data.extraRows || '').split(/\r?\n/)
    .map(line => line.split('|'))
    .filter(parts => parts.length > 1 && parts[0].trim())
    .slice(0, 20)
    .map(parts => ({ label: fill(parts[0].trim()), text: fill(parts.slice(1).join('|').trim()) }))

  // Without the icon, status updates have nowhere to show the list either.
  if (data.hidePluginList) {
    data.pluginList = []
    data.hasPlugins = false
  }

  data.mapshow = data.mapshow == 'on' ? true : false
  data.mapshowlarge = data.mapshowlarge == 'on' ? true : false

  data.uri = data.mapuri || `http://${data.address}:8123/`

  if (data.mapplugin === 'overviewer') {
    data.uri += `${data.mapx ? data.mapx : 0}/`
    data.uri += '64/'
    data.uri += `${data.mapz ? data.mapz : 0}/`
    data.uri += `${data.mapzoom ? data.mapzoom : -2}/`
    data.uri += '0/0/'
  } else {
    data.uri += '?nopanel=true&hidechat=true&nogui=true'
    data.uri += (data.mapx ? `&x=${data.mapx}` : '')
    data.uri += (data.mapz ? `&z=${data.mapz}` : '')
    data.uri += (data.mapzoom ? `&zoom=${data.mapzoom}` : '')
  }

  data.modalID = `serverstatusmap${data.sid}`

  // Pocket avatars are sent by the Minecraft server, not fetched.
  if (!data.showAvatars || data.pocket) return next(null, data)

  ensureServerAvatars(data.sid, (data.players || []).map(player => player.name))

  next(null, data)
}

module.exports = { render }
