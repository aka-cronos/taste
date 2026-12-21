import { createHash, randomBytes } from 'node:crypto'
import type { Browser } from '@e2e-dev/web'
import { test } from '@e2e-dev/web'
import { credentials, expect } from 'e2e'
import { z } from 'zod'
import { ownedTest } from './support/owned'
import { publishNote } from './support/publish-note'

function holdResponse() {
  let release: () => void = () => undefined
  const pending = new Promise<void>(resolve => {
    release = resolve
  })
  return { pending, release }
}

async function openWithoutHydration(browser: Browser, url: string) {
  const clientEntry = '**/@id/virtual:tanstack-start-dev-client-entry'
  let blockedScript = false
  await browser.route(clientEntry, async route => {
    await route.abort()
    blockedScript = true
  })
  try {
    await browser.goto(url, { waitUntil: 'domcontentloaded' })
    await expect.poll(() => blockedScript).toBe(true)
  } finally {
    await browser.unroute(clientEntry)
  }
}

async function tryNativeSubmit(browser: Browser, inputSelector?: string) {
  const before = await browser.evaluate(() => performance.timeOrigin)
  const point = await browser.evaluate(selector => {
    const button = document.querySelector<HTMLButtonElement>(
      'form button[type=submit]',
    )
    if (!button?.disabled) {
      throw new Error(
        'Expected the server-rendered submit button to be disabled',
      )
    }
    document
      .querySelector<HTMLElement>(selector || 'form button[type=submit]')
      ?.focus()
    button.scrollIntoView({ block: 'center' })
    const bounds = button.getBoundingClientRect()
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
  }, inputSelector ?? '')
  const url = await browser.url()
  await browser.keyboard.press('Enter')
  await browser.mouse.move(point.x, point.y)
  await browser.mouse.down()
  await browser.mouse.up()
  await expect(browser).toHaveURL(url)
  expect(await browser.evaluate(() => performance.timeOrigin)).toBe(before)
}

test.describe('shared submit button hydration', () => {
  test('test login protects the password before hydration and signs in afterwards', async ({
    app,
    browser,
    screen,
  }) => {
    const password = screen.getByLabel('Test login password')
    const submit = screen.getByRole('button', 'Sign in as test owner')
    await openWithoutHydration(
      browser,
      new URL('/test-login', app.baseUrl).href,
    )
    await expect(submit).toBeDisabled()
    await expect(password).toBeDisabled()
    await expect(browser.locator('form')).toHaveAttribute('method', 'post')
    await expect(browser.locator('form fieldset')).toHaveAttribute(
      'disabled',
      '',
    )
    await tryNativeSubmit(browser, 'input[type=password]')

    await browser.reload()
    await expect(submit).toBeEnabled()
    await password.fill(credentials.user('owner').password)
    const login = { method: 'POST', url: '**/api/auth/test-login' }
    const { pending, release } = holdResponse()
    await browser.route(login, async route => {
      await pending
      await route.continue()
    })
    try {
      await submit.tap()
      await expect(screen.getByRole('button', 'Saving…')).toBeDisabled()
    } finally {
      release()
    }
    await expect(browser).toHaveURL('/inbox')
    await expect(screen.getByRole('navigation', 'Inbox views')).toBeVisible()
  })

  ownedTest(
    'item edit blocks native submission and saves after hydration',
    { session: 'owner' },
    async ({ app, browser, screen, ownedPaths }) => {
      const label = `Hydration test ${randomBytes(4).toString('hex')}`
      const path = await publishNote({ app, screen }, label)
      ownedPaths.push(path)
      const editUrl = new URL(`${path}?edit=true`, app.baseUrl).href
      const title = screen.getByRole('textbox', 'Title')
      const submit = screen.getByRole('button', 'Save changes')
      await openWithoutHydration(browser, editUrl)
      await expect(submit).toBeDisabled()
      await title.fill('Unsaved hydration edit')
      await tryNativeSubmit(browser, '#edit form input')
      await expect(title).toHaveValue('Unsaved hydration edit')

      await browser.reload()
      await expect(submit).toBeEnabled()
      await title.fill(label)
      await submit.tap()
      await expect(browser).toHaveURL(path)
      await expect(screen.getByRole('heading', label)).toBeVisible()

      await app.open(`${path}?edit=true`)
      await expect(submit).toBeEnabled()
      const mutation = { method: 'POST', url: '**/_serverFn/**' }
      const { pending, release } = holdResponse()
      await browser.route(mutation, async route => {
        await pending
        await route.abort()
      })
      const dialog = screen.getByRole('alertdialog')
      try {
        await screen.getByRole('button', 'Delete item').tap()
        await dialog.getByRole('button', 'Delete permanently').tap()
        await expect(dialog.getByRole('button', 'Deleting…')).toBeDisabled()
        await expect(
          browser.locator('#edit form button[type=submit]'),
        ).toHaveAttribute('disabled', '')
      } finally {
        release()
        await browser.unroute(mutation)
      }
      await expect(dialog.getByRole('alert')).toBeVisible()
    },
  )

  test('consent keeps its authorization request before hydration and approves afterwards', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const callbackPath = '/e2e/oauth-callback'
    const redirectUri = new URL(callbackPath, app.baseUrl).href
    const registration = await fetch(
      new URL('/api/auth/oauth2/register', app.baseUrl),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Hydration test client',
          redirect_uris: [redirectUri],
          scope: 'mcp:read',
          token_endpoint_auth_method: 'none',
        }),
      },
    )
    expect(registration.status).toBe(201)
    const { client_id: clientId } = z
      .object({ client_id: z.string() })
      .parse(await registration.json())
    const state = randomBytes(16).toString('base64url')
    const query = new URLSearchParams({
      client_id: clientId,
      code_challenge: createHash('sha256')
        .update(randomBytes(32).toString('base64url'))
        .digest('base64url'),
      code_challenge_method: 'S256',
      redirect_uri: redirectUri,
      resource: new URL('/mcp', app.baseUrl).href,
      response_type: 'code',
      scope: 'mcp:read',
      state,
    })
    const authorizeUrl = new URL(
      `/api/auth/oauth2/authorize?${query}`,
      app.baseUrl,
    )
    const submit = screen.getByRole('button', 'Allow read access')
    await openWithoutHydration(browser, authorizeUrl.href)
    const consentUrl = new URL(await browser.url())
    expect(consentUrl.pathname).toBe('/mcp/authorize')
    expect(consentUrl.searchParams.get('client_id')).toBe(clientId)
    expect(consentUrl.searchParams.has('sig')).toBe(true)
    await expect(submit).toBeDisabled()
    await tryNativeSubmit(browser)

    await browser.route(`**${callbackPath}**`, route =>
      route.fulfill({ body: 'Connected.', contentType: 'text/plain' }),
    )
    await browser.reload()
    await expect(submit).toBeEnabled()
    await submit.tap()
    await expect(screen.getByText('Connected.')).toBeVisible()
    const callback = new URL(await browser.url())
    expect(callback.searchParams.get('state')).toBe(state)
    expect(callback.searchParams.get('code')).toBeTruthy()
  })
})
