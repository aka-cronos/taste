import type { IntakeStorage } from '@/lib/items/intake'
import type { CheckMcpAccess } from '@/lib/mcp/access'
import { readJsonBody } from '@/lib/mcp/body'
import { createTools } from '@/lib/mcp/tools'

/**
 * Answers a request to `/mcp`: the access checks, then the tools. The owner can
 * disconnect the agent while the body arrives, so the approval that counts is
 * the one in force once it has.
 */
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
  const body = await readJsonBody(request.body)
  if (body instanceof Response) {
    return body
  }
  const current = await access.recheck()
  if (current instanceof Response) {
    return current
  }
  return createTools(storage, new URL(request.url).origin, {
    writes: current.canWrite,
  }).fetch(request, { parsedBody: body.json })
}
