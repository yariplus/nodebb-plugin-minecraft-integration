const { nconf } = require('../nodebb')
const { URLSearchParams } = require('url')

// The host of a server address, without its Minecraft port: "host:25565"
// and "[::1]:25565" are "host" and "[::1]".
function mapHost (address) {
  const text = String(address || '').trim()
  const ipv6 = text.match(/^(\[[^\]]+\])(?::\d+)?$/)

  if (ipv6) return ipv6[1]

  return text.replace(/:\d+$/, '')
}

// The address of the map set on the widget or, without one, Dynmap's
// default port on the Minecraft server's host, with the forum's scheme so
// an HTTPS forum does not block it as mixed content.
function baseUri (data) {
  const scheme = /^https:/i.test(nconf.get('url') || '') ? 'https' : 'http'
  const uri = String(data.mapuri || '').trim() || `${scheme}://${mapHost(data.address)}:8123/`

  return uri.slice(-1) === '/' ? uri : `${uri}/`
}

// The map, centred and zoomed as set on the widget, without the map
// plugin's panels.
function mapUri (data) {
  const { mapplugin, mapx, mapz, mapzoom, mapworld, maptype } = data
  const num = (value, fallback) => (/^-?\d+$/.test(String(value || '').trim()) ? String(value).trim() : fallback)
  const uri = baseUri(data)

  if (mapplugin === 'overviewer') {
    // Overviewer keeps its view in the hash: #/x/y/z/zoom/world/map.
    const world = mapworld ? encodeURIComponent(mapworld) : '0'
    const map = maptype ? encodeURIComponent(maptype) : '0'

    return `${uri}#/${num(mapx, 0)}/64/${num(mapz, 0)}/${num(mapzoom, -2)}/${world}/${map}`
  }

  const params = new URLSearchParams({ nopanel: 'true', hidechat: 'true', nogui: 'true' })

  if (mapworld) params.set('worldname', mapworld)
  if (maptype) params.set('mapname', maptype)
  if (num(mapx)) params.set('x', num(mapx))
  if (num(mapz)) params.set('z', num(mapz))
  if (num(mapzoom)) params.set('zoom', num(mapzoom))

  return `${uri}?${params}`
}


function render (data, callback) {
  const { sid, isServerOnline } = data

  callback(null, {
    sid,
    mapuri: mapUri(data),
    // A link to the map with its own controls, in a new tab.
    showLargeMap: data.showlargemap === 'on',
    fullMapUri: baseUri(data),
    isServerOnline,
  })
}

module.exports = { render, mapHost, mapUri, baseUri }
