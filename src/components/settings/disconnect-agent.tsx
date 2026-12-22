import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { disconnectAgent } from '@/lib/mcp/agents-server'

/** Cuts an agent's access, after asking. */
export function DisconnectAgent({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false)
  const disconnect = useMutation({
    mutationFn: async () => {
      await disconnectAgent({ data: { id } })
      toast.success(`${name} disconnected.`)
    },
  })
  return (
    <AlertDialog
      onOpenChange={next => {
        if (!disconnect.isPending) {
          disconnect.reset()
          setOpen(next)
        }
      }}
      open={open}
    >
      <AlertDialogTrigger
        render={
          <Button
            aria-label={`Disconnect ${name}`}
            size='sm'
            variant='outline'
          />
        }
      >
        Disconnect
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className='wrap-anywhere'>
            Disconnect {name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            It loses access right away. To use it again, connect it and approve
            it like the first time. What it saved stays.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {disconnect.isError ? (
          <p role='alert'>Could not disconnect the agent. Please try again.</p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={disconnect.isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={disconnect.isPending}
            onClick={() => disconnect.mutate()}
            variant='destructive'
          >
            {disconnect.isPending ? 'Disconnecting…' : 'Disconnect'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
