import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppForm } from '@/components/forms/app-form'

afterEach(cleanup)

function SampleForm({
  disabled,
  onSubmit,
}: {
  disabled?: boolean
  onSubmit: () => void
}) {
  const form = useAppForm({ defaultValues: {}, onSubmit })
  return (
    <form.AppForm>
      <form
        onSubmit={event => {
          event.preventDefault()
          form.handleSubmit()
        }}
      >
        <form.SubmitButton disabled={disabled}>Send</form.SubmitButton>
      </form>
    </form.AppForm>
  )
}

it('stays disabled while the caller disables it and submits once it does not', async () => {
  const onSubmit = vi.fn()
  const { rerender } = render(<SampleForm disabled onSubmit={onSubmit} />)
  const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send' })
  expect(send.disabled).toBe(true)
  fireEvent.click(send)
  expect(onSubmit).not.toHaveBeenCalled()

  rerender(<SampleForm onSubmit={onSubmit} />)
  expect(send.disabled).toBe(false)
  fireEvent.click(send)
  await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
})
