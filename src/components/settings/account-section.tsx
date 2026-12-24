import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { LogOutIcon } from 'lucide-react'
import { toast } from 'sonner'
import { useSettingsPanel } from '@/components/settings/settings-panel'
import { Button } from '@/components/ui/button'
import { authClient } from '@/lib/auth/client'
import { signOutMutationKey } from '@/lib/query-client'

function SignOut() {
  const queryClient = useQueryClient()
  const { close, open } = useSettingsPanel()
  const mutationKey = signOutMutationKey
  // Counted in the cache, so it holds after closing and reopening Settings.
  const isSigningOut = useIsMutating({ mutationKey }) > 0
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: async () => {
      await authClient.signOut({ fetchOptions: { throw: true } })
    },
    onError: () => toast.error('Could not sign out. Please try again.'),
    // Runs once the session has ended, even though that unmounts this button.
    // The drawer went with the owner; take its URL away too.
    onSuccess: () => (open ? close({ replace: true }) : undefined),
  })
  return (
    <Button
      disabled={isSigningOut}
      onClick={() => {
        if (!queryClient.isMutating({ mutationKey })) {
          mutate()
        }
      }}
      variant='outline'
    >
      <LogOutIcon aria-hidden />
      Sign out
    </Button>
  )
}

/** Who is signed in, and the way out. */
export function AccountSection({ email }: { email: string }) {
  return (
    <section aria-labelledby='settings-account' className='flex flex-col gap-4'>
      <h2 className='font-heading text-lg font-medium' id='settings-account'>
        Account
      </h2>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='text-muted-foreground min-w-0 text-sm wrap-anywhere'>
          Signed in as <span className='text-foreground'>{email}</span>
        </p>
        <SignOut />
      </div>
    </section>
  )
}
