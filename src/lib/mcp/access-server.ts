import { env } from 'cloudflare:workers'
import { ensureAuthSchema, getAuth } from '@/lib/auth/server'
import type { CheckMcpAccess } from '@/lib/mcp/access'
import { createMcpAccess } from '@/lib/mcp/access'

/** `createMcpAccess` with this Worker's auth and database. Server only. */
export const mcpAccess: CheckMcpAccess = async request => {
  await ensureAuthSchema()
  return createMcpAccess({
    auth: getAuth(request),
    db: env.DB,
    ownerEmail: env.OWNER_EMAIL,
  })(request)
}
