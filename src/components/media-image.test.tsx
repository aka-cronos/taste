import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { MediaImage } from '@/components/media-image'

const PLACEHOLDER = 'data:image/webp;base64,UklGRg=='
const image = {
  height: 1200,
  placeholder: PLACEHOLDER,
  url: '/media/a',
  width: 900,
}
const shown = <MediaImage alt='Poster' image={image} src='/media/a/preview' />

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

/** jsdom loads no images, so a test says whether the browser has them. */
const browserHasImage = (complete: boolean) =>
  vi
    .spyOn(HTMLImageElement.prototype, 'complete', 'get')
    .mockReturnValue(complete)
const theImage = () => screen.getByRole('img', { name: 'Poster' })
const isHidden = () => theImage().classList.contains('opacity-0')
const blurred = (root: HTMLElement = document.body) =>
  root.querySelector<HTMLElement>('[data-placeholder]')

async function hydrate() {
  const container = document.createElement('div')
  container.innerHTML = renderToString(shown)
  document.body.appendChild(container)
  const errors: unknown[] = []
  const visibleBefore = !isHidden()
  await act(() => {
    hydrateRoot(container, shown, {
      onRecoverableError: error => errors.push(error),
    })
  })
  return { errors, visibleBefore }
}

it('serves the placeholder and the real size in the HTML', () => {
  const html = document.createElement('div')
  html.innerHTML = renderToString(shown)
  expect(blurred(html)).not.toBeNull()
  expect(html.innerHTML).toContain(
    `--image-placeholder:url(&quot;${PLACEHOLDER}&quot;)`,
  )
  const img = html.querySelector('img')
  expect(img?.getAttribute('src')).toBe('/media/a/preview')
  expect(img?.getAttribute('width')).toBe('900')
  expect(img?.getAttribute('height')).toBe('1200')
})

it('fades the image in once it loads, or swaps it with reduced motion', () => {
  browserHasImage(false)
  render(shown)
  expect(isHidden()).toBe(true)
  expect(theImage().className).not.toContain('transition')
  fireEvent.load(theImage())
  expect(isHidden()).toBe(false)
  expect(theImage().className).toContain('transition-opacity')
  expect(theImage().className).toContain('duration-200')
  expect(theImage().className).toContain('motion-reduce:transition-none')
})

it('never hides an image that loaded before hydration', async () => {
  browserHasImage(true)
  // Its load event is long gone: none is fired here.
  expect(await hydrate()).toEqual({ errors: [], visibleBefore: true })
  expect(isHidden()).toBe(false)
})

it('fades in an image that is still loading at hydration', async () => {
  browserHasImage(false)
  expect((await hydrate()).errors).toEqual([])
  expect(isHidden()).toBe(true)
  fireEvent.load(theImage())
  expect(isHidden()).toBe(false)
})

it('fades over a plain box without a placeholder', () => {
  browserHasImage(false)
  render(
    <MediaImage
      alt='Poster'
      image={{ height: null, url: '/media/a', width: null }}
      src='/media/a'
    />,
  )
  expect(blurred()).toBeNull()
  expect(theImage().parentElement?.classList.contains('bg-muted')).toBe(true)
  expect(theImage().hasAttribute('width')).toBe(false)
  fireEvent.load(theImage())
  expect(isHidden()).toBe(false)
})

it('uncovers an image that fails, so its alt text shows', () => {
  browserHasImage(false)
  const onError = vi.fn()
  render(
    <MediaImage alt='Poster' image={image} onError={onError} src='/media/a' />,
  )
  fireEvent.error(theImage())
  expect(isHidden()).toBe(false)
  expect(onError).toHaveBeenCalledOnce()
})

it('goes back to the placeholder while another version loads', () => {
  browserHasImage(false)
  const { rerender } = render(shown)
  fireEvent.load(theImage())
  rerender(<MediaImage alt='Poster' image={image} src='/media/a' />)
  expect(isHidden()).toBe(true)
  fireEvent.load(theImage())
  expect(isHidden()).toBe(false)
})
