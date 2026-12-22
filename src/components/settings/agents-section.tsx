import { useQuery } from '@tanstack/react-query'
import { ConnectAgent } from '@/components/settings/connect-agent'
import { DisconnectAgent } from '@/components/settings/disconnect-agent'
import { Badge } from '@/components/ui/badge'
import { formatDate } from '@/lib/date'
import type { ConnectedAgent } from '@/lib/mcp/agents'
import { agentsQuery } from '@/lib/queries'

function Day({ time }: { time: number }) {
  return <time dateTime={new Date(time).toISOString()}>{formatDate(time)}</time>
}

function AgentRow({
  agent: { approvedAt, id, lastUsedAt, name },
}: {
  agent: ConnectedAgent
}) {
  return (
    <li className='flex items-center gap-3 py-3'>
      <div className='flex min-w-0 flex-1 flex-col gap-1'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='leading-snug font-medium wrap-anywhere'>{name}</span>
          <Badge variant={lastUsedAt === null ? 'outline' : 'secondary'}>
            {lastUsedAt === null ? 'Pending' : 'Connected'}
          </Badge>
        </div>
        <p className='text-muted-foreground flex flex-wrap gap-x-3 text-xs'>
          <span>
            Approved <Day time={approvedAt} />
          </span>
          {lastUsedAt === null ? null : (
            <span>
              Last used <Day time={lastUsedAt} />
            </span>
          )}
        </p>
      </div>
      <DisconnectAgent id={id} name={name} />
    </li>
  )
}

function AgentList({ email }: { email: string }) {
  const { data: agents, isError } = useQuery(agentsQuery(email))
  if (!agents) {
    return isError ? (
      <p className='text-destructive text-sm' role='alert'>
        Could not load your agents. Please try again.
      </p>
    ) : (
      <p className='text-muted-foreground text-sm'>Loading agents…</p>
    )
  }
  return agents.length ? (
    <ul aria-label='Connected agents' className='flex flex-col divide-y'>
      {agents.map(agent => (
        <AgentRow agent={agent} key={agent.id} />
      ))}
    </ul>
  ) : (
    <p className='text-muted-foreground text-sm'>No agents connected yet.</p>
  )
}

/** The agents that can use this gallery over MCP, and how to connect one. */
export function AgentsSection({ email }: { email: string }) {
  return (
    <section aria-labelledby='settings-agents' className='flex flex-col gap-4'>
      <div className='flex flex-col gap-1'>
        <h2 className='font-heading text-lg font-medium' id='settings-agents'>
          Agents
        </h2>
        <p className='text-muted-foreground text-sm'>
          Agents you approve can search your references, and save to your inbox
          when you allow it.
        </p>
      </div>
      <AgentList email={email} />
      <ConnectAgent />
    </section>
  )
}
