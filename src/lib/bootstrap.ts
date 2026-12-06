import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { ownerFromHeaders } from '@/lib/auth/request'
import { contactUrl } from '@/lib/contact'
import { ownerItems } from '@/lib/items/store'

export const getBootstrap = createServerFn({ method: 'GET' }).handler(
  async () => {
    const owner = await ownerFromHeaders(getRequestHeaders())
    return {
      contactUrl: contactUrl(env.CONTACT_URL),
      inboxCount: owner
        ? await ownerItems({ bucket: env.BUCKET, db: env.DB }).count('inbox')
        : 0,
      owner,
    }
  },
)
