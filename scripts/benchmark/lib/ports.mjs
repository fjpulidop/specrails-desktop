// Keeps TCP ports occupied on the loopback interface for a fault fixture: a
// check that needs a fixed port then finds it taken. Reserved ports (the
// person's own app) are refused.

import net from 'node:net'
import { RESERVED_PORTS } from './isolation.mjs'

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer(socket => socket.destroy())
    server.once('error', error => reject(new Error(`Cannot hold port ${port}: ${error.code ?? error.message}`)))
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => resolve(server))
  })
}

/**
 * Occupy every port of `ports` on 127.0.0.1. Resolves to `{ ports, close() }`;
 * when one port cannot be taken, the ones already held are released and it rejects.
 */
export async function holdPorts(ports) {
  const servers = []
  const close = () => Promise.all(servers.splice(0).map(server => new Promise(resolve => server.close(() => resolve()))))
  try {
    for (const port of ports) {
      if (!Number.isInteger(port) || port < 1024 || port > 65535 || RESERVED_PORTS.includes(port)) throw new Error(`Refusing to hold port ${port}`)
      servers.push(await listen(port))
    }
  } catch (error) {
    await close()
    throw error
  }
  return { ports: [...ports], close }
}
