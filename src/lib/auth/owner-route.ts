import { notFound } from '@tanstack/react-router'
import type { Owner } from '@/lib/auth/owner'

/**
 * The `beforeLoad` of owner-only pages: everyone else gets a plain not-found
 * page, whether or not what they asked for exists. It runs before the loader,
 * also on preload, so the loader can count on `context.owner`. The server
 * functions behind the page check the owner themselves, with `requireOwner`.
 */
export function requireOwnerRoute({
  context: { owner },
}: {
  context: { owner: Owner | null }
}) {
  if (!owner) {
    throw notFound()
  }
  return { owner }
}
