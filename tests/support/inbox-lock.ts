import { once } from 'node:events'
import type { Socket } from 'node:net'
import { connect, createServer } from 'node:net'
import { defineService } from 'e2e'

/** `shared` for flows that write the inbox, `exclusive` for flows that count it. */
export type InboxAccess = 'exclusive' | 'shared'

interface Lease {
  access: InboxAccess
  granted: boolean
  socket: Socket
}

/**
 * The run-wide lock on the owner's inbox. Test files run in separate worker
 * processes against one database, so only the runner can order them. Leases
 * are granted in arrival order: shared leases overlap, an exclusive one waits
 * for those ahead of it and holds back those behind it. A lease lasts as long
 * as its connection, so a worker that dies releases what it held.
 */
export const inboxLock = defineService({
  async *start({ signal }) {
    const leases: Lease[] = []
    const grantReady = () => {
      for (const [index, lease] of leases.entries()) {
        const ready =
          index === 0 ||
          leases.slice(0, index + 1).every(({ access }) => access === 'shared')
        if (ready && !lease.granted) {
          lease.granted = true
          lease.socket.write('granted')
        }
      }
    }
    const server = createServer(socket => {
      socket.once('data', data => {
        const access = data.toString() === 'shared' ? 'shared' : 'exclusive'
        const lease: Lease = { access, granted: false, socket }
        leases.push(lease)
        socket.once('close', () => {
          leases.splice(leases.indexOf(lease), 1)
          grantReady()
        })
        grantReady()
      })
      // A reset connection also emits `close`, which releases the lease.
      socket.on('error', () => undefined)
    })
    server.listen({ host: '127.0.0.1', port: 0, signal })
    await once(server, 'listening', { signal })

    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('The inbox lock has no TCP address')
    }

    yield { port: address.port }

    server.close()
    for (const { socket } of leases) {
      socket.destroy()
    }
  },
})

/** Waits for access to the inbox and returns the function that releases it. */
export const acquireInbox = async (port: number, access: InboxAccess) => {
  const socket = connect({ host: '127.0.0.1', port })
  await new Promise<void>((resolve, reject) => {
    socket.once('data', () => resolve())
    socket.once('error', reject)
    socket.once('close', () => reject(new Error('The inbox lock closed.')))
    socket.write(access)
  })
  return () => {
    socket.destroy()
  }
}
