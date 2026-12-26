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

type Loaded = 'failed' | 'loading' | 'ready'

/**
 * jsdom loads no images, so a test says how far the browser is with each. As in
 * a browser, a failed image is complete but has no size.
 */
function browserImages(stateOf: (src: string | null) => Loaded) {
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(
    function complete(this: HTMLImageElement) {
      return stateOf(this.getAttribute('src')) !== 'loading'
    },
  )
  vi.spyOn(
    HTMLImageElement.prototype,
    'naturalWidth',
    'get',
  ).mockImplementation(function naturalWidth(this: HTMLImageElement) {
    return stateOf(this.getAttribute('src')) === 'ready' ? 900 : 0
  })
}
const browserHasImage = (has: boolean) =>
  browserImages(() => (has ? 'ready' : 'loading'))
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
    browserImages(src => (src === PREVIEW ? 'ready' : 'loading'))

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

  /** Hides when the image's own fade ends, or at once with reduced motion. */
  const previewHidesAfterFade = () =>
    [
      'opacity-0',
      'delay-200',
      'duration-0',
      'motion-reduce:transition-none',
    ].every(name => thePreview()?.classList.contains(name)) &&
    theImage().classList.contains('duration-200')

  it('hides the preview behind the loaded image, which may be translucent', () => {
    browserHasPreview()
    const { rerender } = render(overPreview)
    expect(previewShows()).toBe(true)
    // Nothing delays its return, nor its first appearance.
    expect(thePreview()?.className).not.toContain('transition')
    fireEvent.load(theImage())
    // No transitionend is fired here: the hiding doesn't wait for one.
    expect(previewHidesAfterFade()).toBe(true)
    // Painted with the frame that shows it, so no grey box shows in between.
    expect(theImage().getAttribute('decoding')).toBe('sync')
    expect(theImage().classList.contains('bg-muted')).toBe(false)
    // Another version starts loading: the preview is back at once.
    rerender(
      <MediaImage
        alt='Poster'
        className='size-full'
        image={image}
        preview={PREVIEW}
        src='/media/a'
      />,
    )
    expect(previewShows()).toBe(true)
    expect(thePreview()?.className).not.toContain('transition')
  })

  it('hides the preview behind an image that was ready from the start', () => {
    browserHasImage(true)
    render(overPreview)
    expect(isHidden()).toBe(false)
    expect(previewShows()).toBe(false)
  })

  it('keeps the preview when the image fails', () => {
    browserHasPreview()
    render(overPreview)
    fireEvent.error(theImage())
    expect(isHidden()).toBe(true)
    expect(previewShows()).toBe(true)
  })

  it('keeps the preview when the image failed before React listened', () => {
    browserImages(src => (src === PREVIEW ? 'ready' : 'failed'))
    render(overPreview)
    expect(isHidden()).toBe(true)
    expect(previewShows()).toBe(true)
  })

  it('keeps the placeholder when the preview failed before React listened', () => {
    browserImages(src => (src === PREVIEW ? 'failed' : 'loading'))
    render(overPreview)
    expect(previewShows()).toBe(false)
    expect(blurred()).not.toBeNull()
  })

  describe.each([
    ['no size', { height: null, width: null }],
    ['only a width', { height: null, width: 900 }],
  ])('of an image with %s', (_, size) => {
    const unsized = (src = '/media/a/display') => (
      <MediaImage
        alt='Poster'
        className='h-auto max-h-[80svh] w-auto max-w-full'
        image={{ placeholder: PLACEHOLDER, url: '/media/a', ...size }}
        preview={PREVIEW}
        src={src}
      />
    )
    /** The images in the flow, which give the box its size. */
    const sizing = () =>
      [...document.querySelectorAll('img')]
        .filter(img => !img.classList.contains('absolute'))
        .map(img => img.getAttribute('src'))
    const fillsTheBox = () =>
      ['absolute', 'inset-0', 'size-full', 'object-contain'].every(name =>
        theImage().classList.contains(name),
      ) &&
      // Its own size would win over the box's.
      !['h-auto', 'relative', 'w-auto'].some(name =>
        theImage().classList.contains(name),
      )

    it('keeps the size the preview gave the box when the image loads', () => {
      browserHasPreview()
      const { rerender } = render(unsized())
      expect(previewShows()).toBe(true)
      expect(sizing()).toEqual([PREVIEW])
      expect(fillsTheBox()).toBe(true)
      fireEvent.load(theImage())
      expect(isHidden()).toBe(false)
      expect(sizing()).toEqual([PREVIEW])
      expect(fillsTheBox()).toBe(true)
      // Hidden, but still in the flow.
      expect(previewHidesAfterFade()).toBe(true)
      // The original replaces the display version in the same box.
      rerender(unsized('/media/a'))
      expect(previewShows()).toBe(true)
      expect(sizing()).toEqual([PREVIEW])
      fireEvent.load(theImage())
      expect(isHidden()).toBe(false)
      expect(previewHidesAfterFade()).toBe(true)
      expect(sizing()).toEqual([PREVIEW])
    })

    it('hides the preview but keeps its size when both were ready', () => {
      browserHasImage(true)
      render(unsized())
      expect(isHidden()).toBe(false)
      expect(previewShows()).toBe(false)
      expect(sizing()).toEqual([PREVIEW])
      expect(fillsTheBox()).toBe(true)
    })

    it('keeps the preview and its size when the image fails', () => {
      browserHasPreview()
      render(unsized())
      fireEvent.error(theImage())
      expect(isHidden()).toBe(true)
      expect(previewShows()).toBe(true)
      expect(sizing()).toEqual([PREVIEW])
    })

    it('lets the image size the box when the preview fails', () => {
      browserImages(src => (src === PREVIEW ? 'failed' : 'loading'))
      render(unsized())
      expect(blurred()).not.toBeNull()
      fireEvent.load(theImage())
      expect(isHidden()).toBe(false)
      expect(sizing()).toEqual(['/media/a/display'])
    })

    it('drops a preview that is slower than the image', () => {
      browserHasImage(false)
      const { rerender } = render(unsized())
      fireEvent.load(theImage())
      expect(thePreview()).toBeNull()
      expect(sizing()).toEqual(['/media/a/display'])
      // It holds the box open again while another version loads.
      browserHasPreview()
      rerender(unsized('/media/a'))
      expect(previewShows()).toBe(true)
      expect(sizing()).toEqual([PREVIEW])
    })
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
