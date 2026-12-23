import { toast } from 'sonner'
import { ConfirmAction } from '@/components/confirm-action'
import { Button } from '@/components/ui/button'
import { disconnectAgent } from '@/lib/mcp/agents-server'

/** Cuts an agent's access, after asking. */
export function DisconnectAgent({ id, name }: { id: string; name: string }) {
  return (
    <ConfirmAction
      action={async () => {
        await disconnectAgent({ data: { id } })
        toast.success(`${name} disconnected.`)
      }}
      busyLabel='Disconnecting…'
      confirmLabel='Disconnect'
      description='It loses access right away. To use it again, connect it and approve it like the first time. What it saved stays.'
      error='Could not disconnect the agent. Please try again.'
      title={`Disconnect ${name}?`}
      trigger={
        <Button aria-label={`Disconnect ${name}`} size='sm' variant='outline' />
      }
    />
  )
}
