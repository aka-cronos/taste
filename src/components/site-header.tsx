import { Link } from '@tanstack/react-router'
import { InboxIcon, LibraryIcon, LogInIcon, LogOutIcon } from 'lucide-react'
import { useState } from 'react'
import { SettingsLink } from '@/components/settings/settings-link'
import { ThemeToggle } from '@/components/theme-toggle'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import type { Owner } from '@/lib/auth/owner'
import { itemCountLabel } from '@/lib/items/model'

interface SiteHeaderProps {
  /** Message from a rejected sign-in, shown under the header. */
  authError?: string | null
  /** Items waiting in the owner's inbox. */
  inboxCount?: number
  isSigningOut?: boolean
  onSignIn: () => Promise<unknown>
  onSignOut: () => void
  owner: Owner | null
}

export function SiteHeader({
  authError,
  inboxCount = 0,
  isSigningOut = false,
  onSignIn,
  onSignOut,
  owner,
}: SiteHeaderProps) {
  const [isSigningIn, setIsSigningIn] = useState(false)

  const signIn = async () => {
    setIsSigningIn(true)
    try {
      await onSignIn()
    } finally {
      setIsSigningIn(false)
    }
  }

  return (
    <header className='border-b'>
      <div className='mx-auto flex h-14 max-w-6xl items-center gap-2 px-4'>
        <Link
          className='font-heading mr-auto text-lg font-semibold tracking-tight'
          to='/'
        >
          Taste
        </Link>
        {owner ? (
          <>
            <Link
              aria-label={`Inbox, ${itemCountLabel(inboxCount)}`}
              className={buttonVariants({ variant: 'ghost' })}
              to='/inbox'
            >
              <InboxIcon />
              Inbox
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
            <SettingsLink />
            <span className='text-muted-foreground hidden text-sm sm:inline'>
              {owner.name || owner.email}
            </span>
            <Button disabled={isSigningOut} onClick={onSignOut} variant='ghost'>
              <LogOutIcon />
              <span className='sr-only sm:not-sr-only'>Sign out</span>
            </Button>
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
      {authError ? (
        <p
          className='bg-destructive/10 text-destructive px-4 py-2 text-center text-sm'
          role='alert'
        >
          {authError}
        </p>
      ) : null}
    </header>
  )
}
