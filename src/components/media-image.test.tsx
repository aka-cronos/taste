import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

describe('over a preview that is already on screen', () => {
  const PREVIEW = '/media/a/preview'
  const overPreview = (
    <MediaImage
      alt='Poster'
      className='size-full'
      image={image}
      preview={PREVIEW}
      src='/media/a/display'
    />
  )
  const thePreview = () =>
    document.querySelector<HTMLImageElement>(`img[src="${PREVIEW}"]`)
  const previewShows = () =>
    thePreview()?.classList.contains('opacity-0') === false
  /** The browser holds the preview in memory, and nothing else. */
  const browserHasPreview = () =>
    vi
      .spyOn(HTMLImageElement.prototype, 'complete', 'get')
      .mockImplementation(function complete(this: HTMLImageElement) {
        return this.getAttribute('src') === PREVIEW
      })

  it('shows the preview instead of the placeholder until the image loads', () => {
    browserHasPreview()
    render(overPreview)
    expect(previewShows()).toBe(true)
    expect(blurred()).toBeNull()
    expect(isHidden()).toBe(true)
    // It fills the box, whose size it never decides.
    expect(thePreview()?.classList.contains('absolute')).toBe(true)
    fireEvent.load(theImage())
    expect(isHidden()).toBe(false)
  })

  it('keeps the preview when the image fails', () => {
    browserHasPreview()
    render(overPreview)
    fireEvent.error(theImage())
    expect(isHidden()).toBe(true)
    expect(previewShows()).toBe(true)
  })

  it('shows the placeholder while the preview itself loads', () => {
    browserHasImage(false)
    render(overPreview)
    expect(previewShows()).toBe(false)
    expect(blurred()).not.toBeNull()
    const preview = thePreview()
    if (preview) {
      fireEvent.load(preview)
    }
    expect(previewShows()).toBe(true)
    expect(blurred()).toBeNull()
  })

  it('uncovers the alt text when both fail', () => {
    browserHasImage(false)
    render(overPreview)
    fireEvent.error(theImage())
    expect(isHidden()).toBe(false)
    const preview = thePreview()
    if (preview) {
      fireEvent.error(preview)
    }
    expect(previewShows()).toBe(false)
    expect(isHidden()).toBe(false)
  })

  it('loads an image that is its own preview once', () => {
    browserHasImage(true)
    render(
      <MediaImage alt='Poster' image={image} preview={PREVIEW} src={PREVIEW} />,
    )
    expect(document.querySelectorAll('img')).toHaveLength(1)
  })
})
