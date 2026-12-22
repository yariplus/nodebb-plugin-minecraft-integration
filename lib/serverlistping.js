// Server List Ping: the status a Minecraft server gives its multiplayer
// screen. Used when the server's plugin is not connected to the forum, so the
// widgets still show whether it is up, who is on and its MOTD.
// https://minecraft.wiki/w/Java_Edition_protocol/Server_List_Ping

const net = require('net')
const dns = require('dns')

const { serverIcon } = require('./pictures')
const { isReportedName, isReportedId, clip } = require('./utils')

const DEFAULT_PORT = 25565
const TIMEOUT = 5000

// However the server answers, a ping ends after this long.
const DEADLINE = 15000

// The largest packet taken. A status with a server icon is well under it.
const MAX_PACKET_SIZE = 1024 * 1024

// How deeply nested a description's parts are read.
const MAX_COMPONENT_DEPTH = 32

// After the status, only the pong is waited for: a few bytes. A server that
// keeps sending more is not read any further.
const MAX_AFTER_STATUS = 1024

// The most of each text kept, as for a status a server's plugin sends, and
// the most players of the sample. The game shows 12.
const MAX_VERSION = 256
const MAX_MOTD = 4096
const MAX_SAMPLE = 50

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
// A VarInt is at most five bytes, the fifth holding only its top four bits.
function readVarInt (buffer, offset) {
  let value = 0
  for (let i = 0; i < 5; i++) {
    if (offset + i >= buffer.length) return null
    const byte = buffer[offset + i]
    if (i === 4 && byte > 0x0f) throw new Error('VarInt too long')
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

// The size of the packet at the start of the buffer, with the bytes the
// size took, or null if the buffer ends inside it. Throws if the size could
// not be a packet's.
function readPacketSize (buffer) {
  const size = readVarInt(buffer, 0)
  if (size && !(size.value > 0 && size.value <= MAX_PACKET_SIZE)) throw new Error(`Bad packet size ${size.value}`)
  return size
}

// A whole packet at the start of the buffer, as {id, body, length}, or null
// if more bytes are still to come.
function readPacket (buffer) {
  const size = readPacketSize(buffer)
  if (!size || buffer.length < size.length + size.value) return null

  const id = readVarInt(buffer, size.length)
  if (!id) throw new Error('Empty packet')

  return {
    id: id.value,
    body: buffer.slice(size.length + id.length, size.length + size.value),
    length: size.length + size.value,
  }
}

// How long to wait for the pong once the status has come. A server that
// does not answer it still gave its status.
const PONG_TIMEOUT = 2000

// Asks for the status, then times a ping and its pong, as the game does for
// the bars in its server list. Answers (err, response, latency): latency in
// milliseconds, or the time the status took if the pong did not come.
function ping (address, next) {
  let done = false
  let socket
  let response = null
  let statusTime = 0

  const deadline = setTimeout(() => {
    if (response) return finish(null, response, statusTime)
    finish(new Error(`No answer from ${address} in time`))
  }, DEADLINE)

  const finish = (err, data, latency) => {
    if (done) return
    done = true
    clearTimeout(deadline)
    if (socket) socket.destroy()
    next(err, data, latency)
  }

  resolve(address, (err, target) => {
    if (err) return finish(err)
    if (done) return

    socket = net.connect({ host: target.host, port: target.port })
    // The bytes received and not read yet, as they came, and how many there
    // are. They are joined only once a whole packet is there.
    let chunks = []
    let pending = 0
    let needed = 0
    let sentAt = 0
    let afterStatus = 0

    socket.setTimeout(TIMEOUT, () => {
      if (response) return finish(null, response, statusTime)
      finish(new Error(`No answer from ${target.host}:${target.port}`))
    })
    // Connection errors to a name with two addresses have no message of their own.
    socket.on('error', err => (response ? finish(null, response, statusTime) : finish(new Error(`${target.host}:${target.port}: ${err.message || err.code || 'connection failed'}`))))
    socket.on('close', () => (response ? finish(null, response, statusTime) : finish(new Error(`${target.host}:${target.port} closed the connection`))))

    socket.on('connect', () => {
      const port = Buffer.alloc(2)
      port.writeUInt16BE(target.port)

      // Handshake into the status state, then the status request.
      socket.write(packet(0x00, writeVarInt(PROTOCOL_VERSION), string(target.host), port, writeVarInt(1)))
      sentAt = Date.now()
      socket.write(packet(0x00))
    })

    socket.on('data', chunk => {
      if (response) {
        afterStatus += chunk.length
        if (afterStatus > MAX_AFTER_STATUS) return finish(null, response, statusTime)
      }

      chunks.push(chunk)
      pending += chunk.length

      try {
        if (pending > MAX_PACKET_SIZE + 5) throw new Error('Packet too large')
        if (pending < needed) return

        let received = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)
        let next
        while ((next = readPacket(received))) {
          received = received.slice(next.length)

          if (!response) {
            if (next.id !== 0x00) throw new Error(`Unexpected packet ${next.id}`)

            const size = readVarInt(next.body, 0)
            if (!size || size.value < 0) throw new Error('Bad status')
            const parsed = JSON.parse(next.body.slice(size.length, size.length + size.value).toString('utf8'))
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Bad status')
            response = parsed
            statusTime = Date.now() - sentAt

            // The pong carries back the number the ping sent.
            const payload = Buffer.alloc(8)
            payload.writeBigInt64BE(BigInt(Date.now()))
            sentAt = Date.now()
            socket.write(packet(0x01, payload))
            socket.setTimeout(PONG_TIMEOUT)
          } else if (next.id === 0x01) {
            return finish(null, response, Date.now() - sentAt)
          }
        }

        chunks = received.length ? [received] : []
        pending = received.length
        const size = readPacketSize(received)
        needed = size ? size.length + size.value : 0
      } catch (e) {
        finish(response ? null : e, response, statusTime)
      }
    })
  })
}

const colorCodes = {
  black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3', dark_red: '4', dark_purple: '5', gold: '6', gray: '7',
  dark_gray: '8', blue: '9', green: 'a', aqua: 'b', red: 'c', light_purple: 'd', yellow: 'e', white: 'f',
}
const formatCodes = { obfuscated: 'k', bold: 'l', strikethrough: 'm', underlined: 'n', italic: 'o' }

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)

// A chat component as text with § codes, which the widgets already show.
// Parts nested more deeply than MAX_COMPONENT_DEPTH are left out.
function componentToText (component, inherited = {}, depth = 0) {
  if (component === null || component === undefined || depth > MAX_COMPONENT_DEPTH) return ''
  if (typeof component === 'string' || typeof component === 'number') return componentToText({ text: String(component) }, inherited, depth)
  if (Array.isArray(component)) return component.map(part => componentToText(part, inherited, depth + 1)).join('')
  if (typeof component !== 'object') return ''

  const style = { ...inherited }
  if (component.color) style.color = component.color
  Object.keys(formatCodes).forEach(key => { if (component[key] !== undefined) style[key] = component[key] })

  let codes = ''
  if (own(colorCodes, style.color)) codes += `§${colorCodes[style.color]}`
  // As servers write any other colour in text.
  else if (/^#[0-9a-f]{6}$/i.test(style.color)) codes += `§x${String(style.color).slice(1).replace(/./g, '§$&')}`
  Object.keys(formatCodes).forEach(key => { if (style[key]) codes += `§${formatCodes[key]}` })

  const text = component.text !== undefined ? String(component.text) : ''
  const extra = Array.isArray(component.extra) ? component.extra.map(part => componentToText(part, style, depth + 1)).join('') : ''

  // Every piece starts from a reset, so a sibling does not keep the
  // colour of the one before it.
  return (text ? `§r${codes}${text}` : '') + extra
}

const NO_ID = /^0{8}-?0{4}-?0{4}-?0{4}-?0{12}$/

// The parts of a response the forum stores, in the form a status from the
// server's plugin has. A response it cannot read gives an empty status.
function toStatus (response) {
  try {
    return readStatus(response && typeof response === 'object' ? response : {})
  } catch (e) {
    return readStatus({})
  }
}

function readStatus (response) {
  const players = response.players && typeof response.players === 'object' ? response.players : {}
  const sample = Array.isArray(players.sample) ? players.sample : []

  return {
    version: response.version && response.version.name ? clip(response.version.name, MAX_VERSION) : '',
    // A plain-string description may already carry § codes; leave it alone.
    motd: clip(typeof response.description === 'string' ? response.description : componentToText(response.description).replace(/^§r/, ''), MAX_MOTD),
    onlinePlayers: Math.max(0, parseInt(players.online, 10) || 0),
    maxPlayers: Math.max(0, parseInt(players.max, 10) || 0),
    // Only a sample, of up to 12 players, which servers can hide or fill
    // with lines of text that have a zero id.
    players: sample
      .filter(player => player && isReportedName(player.name) && typeof player.id === 'string' && !NO_ID.test(player.id))
      .map(player => ({ name: player.name, id: player.id.replace(/-/g, '') }))
      .filter(player => isReportedId(player.id))
      .slice(0, MAX_SAMPLE),
    // Only a PNG of an icon's size: see pictures.js.
    icon: typeof response.favicon === 'string' && response.favicon.startsWith('data:image/png;base64,') ? serverIcon(response.favicon) : '',
  }
}

module.exports = { ping, toStatus, componentToText, parseAddress, writeVarInt, readVarInt }
