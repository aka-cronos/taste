import { z } from 'zod'

/** Better Auth's answer when the client should go to `url` next. */
export const redirectSchema = z.object({ url: z.string() })

/** What tests read of a dynamic client registration. */
export const clientSchema = z.object({ client_id: z.string() })

/** A token response; only clients with `offline_access` get a refresh token. */
export const tokensSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
})
