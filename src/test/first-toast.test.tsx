import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { LazyToaster } from '@/components/lazy-toaster'
import { copyText } from '@/lib/copy-text'
import { stubClipboard } from '@/test/dom'

it('shows a toast that comes before the toaster has loaded', async () => {
  stubClipboard()
  render(<LazyToaster />)
  expect(document.querySelector('[data-sonner-toaster]')).toBeNull()
  await copyText('https://taste.example/items/one', 'link')
  expect(await screen.findByText('Link copied.')).toBeTruthy()
})
