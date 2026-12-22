import type { IntakeStorage } from '@/lib/items/intake'
import type { CheckMcpAccess } from '@/lib/mcp/access'
import { createTools } from '@/lib/mcp/tools'

/** Answers a request to `/mcp`: the access checks, then the tools. */
export async function handleMcp(
  request: Request,
  mcpAccess: CheckMcpAccess,
  storage: IntakeStorage,
) {
  const access = await mcpAccess(request)
  if (access instanceof Response) {
    return access
  }
  if (request.method !== 'POST') {
    return new Response(null, { headers: { Allow: 'POST' }, status: 405 })
  }
  return createTools(storage, new URL(request.url).origin, {
    writes: access.canWrite,
  }).fetch(request)
}
