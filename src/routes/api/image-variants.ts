import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { ownerFromHeaders } from '@/lib/auth/request'
import { handleVariantBackfill } from '@/lib/items/image-variants-backfill'

// Backfills image variants, one batch per request. See docs/deployment.md.
export const Route = createFileRoute('/api/image-variants')({
  server: {
    handlers: {
      POST: ({ request }) =>
        handleVariantBackfill({
          bucket: env.BUCKET,
          db: env.DB,
          images: env.IMAGES,
          isOwner: async () =>
            (await ownerFromHeaders(request.headers)) !== null,
          request,
        }),
    },
  },
})
