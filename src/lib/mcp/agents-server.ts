import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { z } from 'zod'
import { getAuth } from '@/lib/auth/server'
import { requireOwner } from '@/lib/auth/session'
import { connectedAgents } from '@/lib/mcp/agents'

const agents = () =>
  connectedAgents({
    auth: getAuth(),
    db: env.DB,
    headers: getRequestHeaders(),
  })

export const getAgents = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .handler(() => agents().list())

export const disconnectAgent = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) =>
    z.object({ id: z.string().min(1) }).parse(input),
  )
  .handler(({ data }) => agents().disconnect(data.id))
