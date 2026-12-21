import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Route } from '@/routes/test-login'
import { hydrateWithRouter } from '@/test/router'

vi.mock('@/lib/auth/test-login-server', () => ({
  getTestLoginEnabled: vi.fn(),
}))
afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('takes no password and no click before hydration, then signs in with a POST', async () => {
  const request = vi.fn(() =>
    Promise.resolve(new Response(null, { status: 401 })),
  )
  vi.stubGlobal('fetch', request)
  const Component = Route.options.component as () => React.ReactNode
  const nativeSubmit = vi.fn((event: Event) => event.preventDefault())
  const { errors } = await hydrateWithRouter(<Component />, container => {
    container.addEventListener('submit', nativeSubmit)
    const password = screen.getByLabelText('Test login password')
    const signIn = screen.getByRole('button', { name: 'Sign in as test owner' })
    expect(password.matches(':disabled')).toBe(true)
    expect(signIn.matches(':disabled')).toBe(true)
    // A native submit, if one ever got through, keeps the password in the body.
    expect(container.querySelector('form')?.method).toBe('post')
    signIn.click()
    expect(nativeSubmit).not.toHaveBeenCalled()
    container.removeEventListener('submit', nativeSubmit)
  })
  expect(errors).toEqual([])

  const password = screen.getByLabelText('Test login password')
  expect(password.matches(':disabled')).toBe(false)
  fireEvent.change(password, { target: { value: 'wrong-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in as test owner' }))
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Sign-in failed',
  )
  expect(request).toHaveBeenCalledExactlyOnceWith(
    '/api/auth/test-login',
    expect.objectContaining({
      body: JSON.stringify({ password: 'wrong-password' }),
      method: 'POST',
    }),
  )
})
