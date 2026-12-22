import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { mcpAccess } from '@/lib/mcp/access-server'
import { handleMcp } from '@/lib/mcp/handler'

function handle({ request }: { request: Request }) {
  return handleMcp(request, mcpAccess, {
    bucket: env.BUCKET,
    db: env.DB,
    images: env.IMAGES,
  })
}

export const Route = createFileRoute('/mcp')({
  server: { handlers: { DELETE: handle, GET: handle, POST: handle } },
})
