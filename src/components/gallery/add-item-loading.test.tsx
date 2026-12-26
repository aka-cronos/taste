import { fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AddItem } from '@/components/gallery/add-item'
import { elementOf } from '@/test/dom'
import { renderWithRouter } from '@/test/router'

vi.mock('@/lib/items/add', () => ({ addManualItem: vi.fn() }))

it('keeps what was pasted before the form had loaded', async () => {
  await renderWithRouter(<AddItem />)
  fireEvent.paste(document.body, {
    clipboardData: { files: [], getData: () => 'https://example.com/early' },
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  await screen.findByRole('dialog', { name: 'Add item' })
  expect(elementOf(HTMLInputElement, screen.getByLabelText('URL')).value).toBe(
    'https://example.com/early',
  )
})
