import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AddItem as AddItemComponent } from '@/components/gallery/add-item'
import { elementOf } from '@/test/dom'
import { renderWithRouter } from '@/test/router'

vi.mock('@/lib/items/add', () => ({ addManualItem: vi.fn() }))

// Each test starts before the form has loaded.
beforeEach(() => {
  vi.resetModules()
})
afterEach(cleanup)

function pasteLink() {
  fireEvent.paste(document.body, {
    clipboardData: { files: [], getData: () => 'https://example.com/early' },
  })
}

function url() {
  return elementOf(HTMLInputElement, screen.getByLabelText('URL')).value
}

/** Controls the form from outside, as the gallery does from the URL. */
function Page({ Add }: { Add: typeof AddItemComponent }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Add onOpenChange={setOpen} open={open} />
      <button onClick={() => setOpen(false)} type='button'>
        Back
      </button>
    </>
  )
}

it('keeps what was pasted before the form had loaded', async () => {
  const { AddItem } = await import('@/components/gallery/add-item')
  await renderWithRouter(<AddItem />)
  pasteLink()
  expect(screen.queryByRole('dialog')).toBeNull()
  await screen.findByRole('dialog', { name: 'Add item' })
  expect(url()).toBe('https://example.com/early')
})

it('forgets what was pasted when the owner leaves before the form has loaded', async () => {
  const { AddItem, LazyAddItemDrawer } = await import(
    '@/components/gallery/add-item'
  )
  await renderWithRouter(<Page Add={AddItem} />)
  pasteLink()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  await act(LazyAddItemDrawer.preload)
  fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
  await screen.findByRole('dialog', { name: 'Add item' })
  expect(url()).toBe('')
})
