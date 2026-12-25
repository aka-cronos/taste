import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { ownerFromHeaders } from '@/lib/auth/request'
import { contactUrl } from '@/lib/contact'
import { ownerItems } from '@/lib/items/store'
import { ownerMemories } from '@/lib/memories/store'

export const getBootstrap = createServerFn({ method: 'GET' }).handler(
  async () => {
    const owner = await ownerFromHeaders(getRequestHeaders())
    const [items, memories] = owner
      ? await Promise.all([
          ownerItems({ bucket: env.BUCKET, db: env.DB }).count('inbox'),
          ownerMemories(env.DB).count('inbox'),
        ])
      : [0, 0]
    return {
      contactUrl: contactUrl(env.CONTACT_URL),
      /** Everything waiting in the inbox: items and memories. */
      inboxCount: items + memories,
      /** How many of those are memories. */
      inboxMemoryCount: memories,
      owner,
    }
  },
)
