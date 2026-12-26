import { Link } from '@tanstack/react-router'
import { BrainIcon, InboxIcon, LibraryIcon, LogInIcon } from 'lucide-react'
import { useState } from 'react'
import { ReloadButton } from '@/components/reload-notice'
import { SettingsLink } from '@/components/settings/settings-link'
import { ThemeToggle } from '@/components/theme-toggle'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import type { Owner } from '@/lib/auth/owner'

interface SiteHeaderProps {
  /** Message from a rejected sign-in, shown under the header. */
  authError?: string | null
  /** Items and memories waiting in the owner's inbox. */
  inboxCount?: number
  /** A sign-out is still finishing, so signing in has to wait. */
  isSigningOut?: boolean
  /** Starts the sign-in. When it rejects, the header says so. */
  onSignIn: () => Promise<unknown>
  owner: Owner | null
}

export function SiteHeader({
  authError,
  inboxCount = 0,
  isSigningOut = false,
  onSignIn,
  owner,
}: SiteHeaderProps) {
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [signInFailed, setSignInFailed] = useState(false)
  const error = signInFailed ? 'Could not start the sign-in.' : authError

  const signIn = async () => {
    setIsSigningIn(true)
    setSignInFailed(false)
    try {
      await onSignIn()
    } catch {
      setSignInFailed(true)
    } finally {
      setIsSigningIn(false)
    }
  }

  return (
    <header className='border-b'>
      <div className='mx-auto flex h-14 max-w-6xl items-center gap-1 px-4 sm:gap-2'>
        <Link
          className='font-heading mr-auto text-lg font-semibold tracking-tight'
          to='/'
        >
          Taste
        </Link>
        {owner ? (
          <>
            <Link
              aria-label={`Inbox, ${inboxCount} waiting`}
              className={buttonVariants({ variant: 'ghost' })}
              to='/inbox'
            >
              <InboxIcon />
              {/* The narrowest phones only have room for the icon and count. */}
              <span className='hidden min-[22.5rem]:inline'>Inbox</span>
              {inboxCount > 0 ? (
                <Badge aria-hidden className='tabular-nums'>
                  {inboxCount}
                </Badge>
              ) : null}
            </Link>
            <Link
              className={buttonVariants({ variant: 'ghost' })}
              to='/collections'
            >
              <LibraryIcon />
              {/* Phones only have room for the icon. */}
              <span className='sr-only sm:not-sr-only'>Collections</span>
            </Link>
            <Link
              className={buttonVariants({ variant: 'ghost' })}
              to='/memories'
            >
              <BrainIcon />
              <span className='sr-only sm:not-sr-only'>Memories</span>
            </Link>
            <SettingsLink />
            <span className='text-muted-foreground hidden text-sm md:inline'>
              {owner.name || owner.email}
            </span>
          </>
        ) : (
          <Button
            disabled={isSigningIn || isSigningOut}
            onClick={signIn}
            variant='ghost'
          >
            <LogInIcon />
            Sign in
          </Button>
        )}
        <ThemeToggle />
      </div>
      {error ? (
        <div
          className='bg-destructive/10 text-destructive flex flex-wrap items-center justify-center gap-x-3 gap-y-2 px-4 py-2 text-center text-sm'
          role='alert'
        >
          <p>{error}</p>
          {signInFailed ? <ReloadButton /> : null}
        </div>
      ) : null}
    </header>
  )
}
