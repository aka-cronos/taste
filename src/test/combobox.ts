import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect } from 'vitest'

/** Opens a searchable field's list and checks what assistive technology reads. */
export async function expectNamedWhileOpen(name: string) {
  const input = await screen.findByRole<HTMLInputElement>('combobox', { name })
  await waitFor(() => expect(input.disabled).toBe(false))
  act(() => input.focus())
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  await screen.findByRole('listbox')
  expect(input.getAttribute('aria-expanded')).toBe('true')
  expect(screen.queryAllByRole('combobox', { name })).toEqual([input])
  expect(screen.queryAllByRole('listbox', { name })).toHaveLength(1)
}
