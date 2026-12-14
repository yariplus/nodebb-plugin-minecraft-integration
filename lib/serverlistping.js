// Server List Ping: the status a Minecraft server gives its multiplayer
// screen. Used when the server's plugin is not connected to the forum, so the
// widgets still show whether it is up, who is on and its MOTD.
// https://minecraft.wiki/w/Java_Edition_protocol/Server_List_Ping

const net = require('net')
const dns = require('dns')

const DEFAULT_PORT = 25565
const TIMEOUT = 5000

// Any protocol version gets an answer; -1 is the one meant for pings.
const PROTOCOL_VERSION = -1

function writeVarInt (value) {
  const bytes = []
  value >>>= 0
  do {
    let byte = value & 0x7f
    value >>>= 7
    if (value) byte |= 0x80
    bytes.push(byte)
  } while (value)
  return Buffer.from(bytes)
}

// The value and the bytes it took, or null if the buffer ends inside it.
function readVarInt (buffer, offset) {
  let value = 0
  for (let i = 0; i < 5; i++) {
    if (offset + i >= buffer.length) return null
    const byte = buffer[offset + i]
    value |= (byte & 0x7f) << (7 * i)
    if (!(byte & 0x80)) return { value, length: i + 1 }
  }
  throw new Error('VarInt too long')
}

function packet (id, ...fields) {
  const body = Buffer.concat([writeVarInt(id), ...fields])
  return Buffer.concat([writeVarInt(body.length), body])
}

function string (text) {
  const bytes = Buffer.from(text, 'utf8')
  return Buffer.concat([writeVarInt(bytes.length), bytes])
}

// "host", "host:port" or "[v6]:port". Without a port, the server's SRV
// record is used if it has one, as the game does.
function parseAddress (address) {
  address = String(address || '').trim()
  let match = address.match(/^\[([^\]]+)\](?::(\d+))?$/) || address.match(/^([^:]+)(?::(\d+))?$/)
  if (!match) return null
  const port = match[2] ? parseInt(match[2], 10) : null
  if (port !== null && !(port > 0 && port < 65536)) return null
  return { host: match[1], port }
}

function resolve (address, next) {
  const parsed = parseAddress(address)
  if (!parsed || !parsed.host) return next(new Error(`Not a server address: ${address}`))
  if (parsed.port || net.isIP(parsed.host)) return next(null, { host: parsed.host, port: parsed.port || DEFAULT_PORT })

  dns.resolveSrv(`_minecraft._tcp.${parsed.host}`, (err, records) => {
    if (err || !records || !records.length) return next(null, { host: parsed.host, port: DEFAULT_PORT })
    next(null, { host: records[0].name, port: records[0].port })
  })
}

// Calls next(err, response) with the server's JSON status response.
function ping (address, next) {
  let done = false
  const finish = (err, data) => {
    if (done) return
    done = true
    next(err, data)
  }

  resolve(address, (err, target) => {
    if (err) return finish(err)

    const socket = net.connect({ host: target.host, port: target.port })
    let received = Buffer.alloc(0)

    socket.setTimeout(TIMEOUT, () => {
      socket.destroy()
      finish(new Error(`No answer from ${target.host}:${target.port}`))
    })
    // Connection errors to a name with two addresses have no message of their own.
    socket.on('error', err => finish(new Error(`${target.host}:${target.port}: ${err.message || err.code || 'connection failed'}`)))
    socket.on('close', () => finish(new Error(`${target.host}:${target.port} closed the connection`)))

    socket.on('connect', () => {
      const port = Buffer.alloc(2)
      port.writeUInt16BE(target.port)

      // Handshake into the status state, then the status request.
      socket.write(packet(0x00, writeVarInt(PROTOCOL_VERSION), string(target.host), port, writeVarInt(1)))
      socket.write(packet(0x00))
    })

    socket.on('data', chunk => {
      received = Buffer.concat([received, chunk])

      try {
        const length = readVarInt(received, 0)
        if (!length || received.length < length.length + length.value) return

        let offset = length.length
        const id = readVarInt(received, offset)
        offset += id.length
        if (id.value !== 0x00) throw new Error(`Unexpected packet ${id.value}`)

        const size = readVarInt(received, offset)
        offset += size.length
        const json = received.slice(offset, offset + size.value).toString('utf8')

        socket.destroy()
        finish(null, JSON.parse(json))
      } catch (e) {
        socket.destroy()
        finish(e)
      }
    })
  })
}

const colorCodes = {
  black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3', dark_red: '4', dark_purple: '5', gold: '6', gray: '7',
  dark_gray: '8', blue: '9', green: 'a', aqua: 'b', red: 'c', light_purple: 'd', yellow: 'e', white: 'f',
}
const formatCodes = { obfuscated: 'k', bold: 'l', strikethrough: 'm', underlined: 'n', italic: 'o' }

// A chat component as text with § codes, which the widgets already show.
function componentToText (component, inherited = {}) {
  if (component === null || component === undefined) return ''
  if (typeof component === 'string' || typeof component === 'number') return componentToText({ text: String(component) }, inherited)
  if (Array.isArray(component)) return component.map(part => componentToText(part, inherited)).join('')

  const style = { ...inherited }
  if (component.color) style.color = component.color
  Object.keys(formatCodes).forEach(key => { if (component[key] !== undefined) style[key] = component[key] })

  let codes = ''
  if (colorCodes[style.color]) codes += `§${colorCodes[style.color]}`
  Object.keys(formatCodes).forEach(key => { if (style[key]) codes += `§${formatCodes[key]}` })

  const text = component.text !== undefined ? String(component.text) : ''
  const extra = Array.isArray(component.extra) ? component.extra.map(part => componentToText(part, style)).join('') : ''

  // Every piece starts from a reset, so a sibling does not keep the
  // colour of the one before it.
  return (text ? `§r${codes}${text}` : '') + extra
}

const NO_ID = /^0{8}-?0{4}-?0{4}-?0{4}-?0{12}$/

// The parts of a response the forum stores, in the form a status from the
// server's plugin has.
function toStatus (response) {
  const players = response.players || {}
  const sample = Array.isArray(players.sample) ? players.sample : []

  return {
    version: response.version && response.version.name ? String(response.version.name) : '',
    // A plain-string description may already carry § codes; leave it as it is.
    motd: typeof response.description === 'string' ? response.description : componentToText(response.description).replace(/^§r/, ''),
    onlinePlayers: parseInt(players.online, 10) || 0,
    maxPlayers: parseInt(players.max, 10) || 0,
    // Only a sample, of up to 12 players, which servers can hide or fill
    // with lines of text that have a zero id.
    players: sample
      .filter(player => player && player.name && player.id && !NO_ID.test(player.id))
      .map(player => ({ name: String(player.name), id: String(player.id).replace(/-/g, '') })),
    icon: typeof response.favicon === 'string' && response.favicon.startsWith('data:image/png;base64,') ? response.favicon : '',
  }
}

module.exports = { ping, toStatus, componentToText, parseAddress, writeVarInt, readVarInt }
