import { useSuspenseQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { bootstrapQuery } from '@/lib/bootstrap-query'

export type InboxSection = 'inbox' | 'memories' | 'discarded'

/**
 * Switches between the items to review, the memories to review and what the
 * owner discarded. The header counts items and memories together, so the tab
 * says how many of them are memories.
 */
export function InboxNav({ current }: { current: InboxSection }) {
  const { inboxMemoryCount } = useSuspenseQuery(bootstrapQuery()).data
  const link = (section: InboxSection) => ({
    'aria-current': current === section ? ('page' as const) : undefined,
    className: buttonVariants({
      size: 'sm',
      variant: current === section ? 'secondary' : 'ghost',
    }),
  })
  return (
    <nav aria-label='Inbox views' className='flex shrink-0 gap-1'>
      <Link
        // Without exact matching, the router marks this link current on the
        // other tabs too.
        activeOptions={{ exact: true }}
        {...link('inbox')}
        to='/inbox'
      >
        Inbox
      </Link>
      <Link
        aria-label={
          inboxMemoryCount > 0
            ? `Memories, ${inboxMemoryCount} waiting`
            : undefined
        }
        {...link('memories')}
        to='/inbox/memories'
      >
        Memories
        {inboxMemoryCount > 0 ? (
          <Badge aria-hidden className='tabular-nums'>
            {inboxMemoryCount}
          </Badge>
        ) : null}
      </Link>
      <Link {...link('discarded')} to='/inbox/discarded'>
        Discarded
      </Link>
    </nav>
  )
}
