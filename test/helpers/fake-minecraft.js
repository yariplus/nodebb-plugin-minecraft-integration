// A stand-in Minecraft server that answers the Server List Ping: the
// handshake, the status request and the ping. Listens on a free port of
// 127.0.0.1.
//
//   const server = await fakeMinecraft({ status, pong: true })
//   server.address   // "127.0.0.1:<port>"
//   await server.close()

const net = require('net')
const { writeVarInt, readVarInt } = require('../../lib/serverlistping')

const packet = (id, body) => {
  const data = Buffer.concat([writeVarInt(id), body])
  return Buffer.concat([writeVarInt(data.length), data])
}

const DEFAULT_STATUS = {
  version: { name: 'Paper 1.21.11', protocol: 774 },
  players: { max: 7, online: 0, sample: [] },
  description: { text: '', extra: [{ text: 'Green ', color: 'green' }, { text: 'bold', color: 'green', bold: true }, { text: ' test MOTD' }] },
}

// options: {status, pong}. pong false: never answers the ping.
module.exports = function fakeMinecraft (options = {}) {
  const status = options.status || DEFAULT_STATUS
  const pong = options.pong !== false
  const sockets = new Set()

  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})

    let buffer = Buffer.alloc(0)
    let packets = 0

    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk])

      for (;;) {
        const size = readVarInt(buffer, 0)
        if (!size || buffer.length < size.length + size.value) return

        const body = buffer.slice(size.length, size.length + size.value)
        buffer = buffer.slice(size.length + size.value)
        const id = readVarInt(body, 0)
        packets++

        // 1: handshake. 2: status request. Then the ping.
        if (packets === 2 && id.value === 0x00) {
          const json = Buffer.from(JSON.stringify(status), 'utf8')
          socket.write(packet(0x00, Buffer.concat([writeVarInt(json.length), json])))
        } else if (packets === 3 && id.value === 0x01 && pong) {
          socket.write(packet(0x01, body.slice(id.length)))
        }
      }
    })
  })

  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    address: `127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => {
      sockets.forEach(socket => socket.destroy())
      server.close(resolve)
    }),
  })))
}
