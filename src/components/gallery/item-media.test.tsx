import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { ItemCard } from '@/components/gallery/item-card'
import { ItemDetail } from '@/components/gallery/item-detail'
import type { GalleryItem, ItemFile } from '@/lib/items/model'
import { stubCarouselLayout } from '@/test/carousel'
import { elementOf } from '@/test/dom'
import { filesOf } from '@/test/item-files'
import { stubPlayback } from '@/test/playback'
import { renderWithRouter } from '@/test/router'
import { DESKTOP_WIDTH, setViewport } from '@/test/viewport'

const PLACEHOLDER = 'data:image/webp;base64,UklGRg=='
const clip: ItemFile = {
  height: 720,
  kind: 'video',
  url: '/media/k/clip',
  width: 960,
}
const poster: ItemFile = {
  displayUrl: '/media/k/poster/display',
  height: 1200,
  kind: 'image',
  placeholder: PLACEHOLDER,
  previewUrl: '/media/k/poster/preview',
  url: '/media/k/poster',
  width: 900,
}
const animation: ItemFile = {
  height: 300,
  kind: 'image',
  url: '/media/k/animation.gif',
  width: 400,
}

const post: GalleryItem = {
  credit: null,
  description: 'Three looks at one poster.',
  id: 'post',
  note: 'Mind the margins.',
  publishedAt: 1,
  sourceUrl: 'https://x.example/ana/1',
  tags: ['poster'],
  title: 'Poster study',
  type: 'image',
  ...filesOf(clip, poster, animation),
}
const video: GalleryItem = {
  ...post,
  sourceUrl: 'https://youtu.be/kPr2ZfWJlbE?t=42',
  title: 'A film',
  type: 'link',
  ...filesOf(poster),
}

let show: ReturnType<typeof stubPlayback>['show']
beforeEach(() => {
  ;({ show } = stubPlayback())
})

const theClip = () =>
  elementOf(HTMLVideoElement, document.querySelector('video'))
const playMark = () => document.querySelector('[data-play-mark]')

describe('on a card', () => {
  const theCard = () => screen.getByRole('link', { name: 'Poster study' })

  it('plays the first file, a clip, without controls, and counts the rest', async () => {
    await renderWithRouter(<ItemCard item={post} />)
    const player = theClip()
    expect(player.getAttribute('src')).toContain('/media/k/clip')
    expect(player.controls).toBe(false)
    expect(player.className).toContain('max-h-[150cqw]')
    expect(theCard().contains(player)).toBe(true)
    show(player)
    expect(player.paused).toBe(false)
    expect(within(theCard()).queryByRole('button')).toBeNull()
    expect(within(theCard()).getByText('1/3')).toBeTruthy()
    expect(theCard().querySelector('img')).toBeNull()
  })

  it('shows the preview and placeholder of a first image', async () => {
    await renderWithRouter(
      <ItemCard item={{ ...post, ...filesOf(poster, clip) }} />,
    )
    expect(screen.getByRole('img').getAttribute('src')).toBe(poster.previewUrl)
    expect(document.querySelector('[data-placeholder]')).toBeTruthy()
    expect(within(theCard()).getByText('1/2')).toBeTruthy()
  })

  it('counts nothing on an item with one file', async () => {
    await renderWithRouter(<ItemCard item={{ ...post, ...filesOf(clip) }} />)
    expect(screen.queryByText('1/1')).toBeNull()
  })

  it('marks a link to a video, but not other links or credits', async () => {
    const view = await renderWithRouter(<ItemCard item={video} />)
    expect(playMark()).toBeTruthy()
    view.unmount()
    await renderWithRouter(
      <>
        <ItemCard item={{ ...video, sourceUrl: 'https://blog.example/' }} />
        <ItemCard item={{ ...video, type: 'image' }} />
      </>,
    )
    expect(playMark()).toBeNull()
  })
})

describe('in the detail', () => {
  const slides = () => screen.getAllByRole('group', { hidden: true })
  const current = () =>
    slides()
      .filter(slide => !slide.hasAttribute('inert'))
      .map(slide => slide.getAttribute('aria-label'))

  beforeEach(stubCarouselLayout)

  it('has every file in order, with its text below', async () => {
    await renderWithRouter(<ItemDetail item={post} published />)
    expect(screen.getByRole('region', { name: 'Files' })).toBeTruthy()
    expect(slides().map(slide => slide.getAttribute('aria-label'))).toEqual([
      '1 of 3',
      '2 of 3',
      '3 of 3',
    ])
    expect(
      slides().map(slide =>
        slide.querySelector('img, video')?.getAttribute('src'),
      ),
    ).toEqual([
      expect.stringContaining(clip.url),
      poster.displayUrl,
      animation.url,
    ])
    expect(theClip().controls).toBe(false)
    expect(
      screen.getByRole('button', { name: 'Pause Poster study' }),
    ).toBeTruthy()
    expect(theClip().muted).toBe(true)
    expect(screen.getByText('Three looks at one poster.')).toBeTruthy()
    expect(screen.getByText('Mind the margins.')).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Tags' })).toBeTruthy()
  })

  it('puts the preview its card showed under the cover, in the drawer only', async () => {
    const files = filesOf(poster, { ...poster, url: '/media/k/other' })
    const previews = () =>
      slides().map(
        slide =>
          slide.querySelectorAll(`img[src="${poster.previewUrl}"]`).length,
      )
    const view = await renderWithRouter(
      <ItemDetail item={{ ...post, ...files }} published variant='drawer' />,
    )
    expect(previews()).toEqual([1, 0])
    view.unmount()
    await renderWithRouter(
      <ItemDetail item={{ ...post, ...files }} published />,
    )
    expect(previews()).toEqual([0, 0])
  })

  it('moves with the arrows, the dots and the keyboard', async () => {
    await renderWithRouter(<ItemDetail item={post} published />)
    const dot = (n: number) =>
      screen.getByRole('button', { name: `Show file ${n}` })
    expect(current()).toEqual(['1 of 3'])
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(current()).toEqual(['2 of 3'])
    expect(dot(2).getAttribute('aria-current')).toBe('true')
    fireEvent.click(dot(3))
    expect(current()).toEqual(['3 of 3'])
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }))
    expect(current()).toEqual(['2 of 3'])
    fireEvent.keyDown(dot(2), { key: 'ArrowLeft' })
    expect(current()).toEqual(['1 of 3'])
  })

  it('keeps the arrows beside the dots, not over the files', async () => {
    await renderWithRouter(<ItemDetail item={post} published />)
    // jsdom has no layout: the e2e flow checks that nothing covers a clip.
    const row = screen.getByRole('button', { name: 'Next slide' }).parentElement
    expect(
      [...(row?.querySelectorAll('button') ?? [])].map(
        button => button.getAttribute('aria-label') ?? button.textContent,
      ),
    ).toEqual([
      'Previous slide',
      'Show file 1',
      'Show file 2',
      'Show file 3',
      'Next slide',
    ])
    expect(row?.querySelector('img, video')).toBeNull()
    expect(row?.querySelector('.absolute')).toBeNull()
  })

  it('moves with the arrow keys from a clip, and keeps the focus', async () => {
    await renderWithRouter(<ItemDetail item={post} published />)
    const clipButton = screen.getByRole('button', {
      name: 'Pause Poster study',
    })
    clipButton.focus()
    fireEvent.keyDown(clipButton, { key: 'ArrowRight' })
    expect(current()).toEqual(['2 of 3'])
    // The clip's slide is inert now, which would drop the focus.
    const dot = screen.getByRole('button', { name: 'Show file 2' })
    expect(document.activeElement).toBe(dot)
    fireEvent.keyDown(dot, { key: 'ArrowLeft' })
    expect(current()).toEqual(['1 of 3'])
  })

  it('drags from a clip without pausing it', async () => {
    await renderWithRouter(<ItemDetail item={post} published />)
    show(theClip())
    const clipButton = screen.getByRole('button', {
      name: 'Pause Poster study',
    })
    fireEvent.mouseDown(clipButton, { button: 0, clientX: 300 })
    // False when the carousel took the move as its own.
    expect(fireEvent.mouseMove(document, { buttons: 1, clientX: 100 })).toBe(
      false,
    )
    fireEvent.mouseUp(document, { clientX: 100 })
    fireEvent.click(clipButton)
    expect(theClip().paused).toBe(false)
  })

  it('loads the neighbors of the file on screen, and the rest when near', async () => {
    const files = ['a', 'b', 'c'].map(name => ({
      ...animation,
      url: `/media/k/${name}`,
    }))
    await renderWithRouter(
      <ItemDetail item={{ ...post, ...filesOf(...files) }} published />,
    )
    const loading = () =>
      slides().map(slide => slide.querySelector('img')?.getAttribute('loading'))
    expect(loading()).toEqual(['eager', 'eager', 'lazy'])
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(loading()).toEqual(['eager', 'eager', 'eager'])
  })

  it('shows a single clip alone, paused with reduced motion', async () => {
    setViewport(DESKTOP_WIDTH, { reducedMotion: true })
    await renderWithRouter(
      <ItemDetail item={{ ...post, ...filesOf(clip) }} published />,
    )
    show(theClip())
    expect(theClip().paused).toBe(true)
    expect(theClip().controls).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Play Poster study' }))
    expect(theClip().paused).toBe(false)
    expect(screen.queryByRole('region', { name: 'Files' })).toBeNull()
  })

  it.each([
    [video.sourceUrl, 'Watch on YouTube'],
    ['https://vimeo.com/76979871', 'Watch on Vimeo'],
  ])('sends viewers of %s to the original', async (sourceUrl, name) => {
    await renderWithRouter(
      <ItemDetail item={{ ...video, sourceUrl }} published />,
    )
    expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(
      sourceUrl,
    )
    expect(playMark()?.closest('a')?.getAttribute('href')).toBe(sourceUrl)
    expect(document.querySelector('iframe, video')).toBeNull()
  })

  it.each([
    ['https://youtu.be/kPr2ZfWJlbE?t=42', 1],
    ['https://blog.example/post', 0],
  ])(
    'opens %s from the cover of several files only',
    async (sourceUrl, marks) => {
      await renderWithRouter(
        <ItemDetail
          item={{ ...video, sourceUrl, ...filesOf(poster, animation, clip) }}
          published
        />,
      )
      const [cover, ...others] = slides()
      const link = cover?.querySelector('img')?.closest('a')
      expect(link?.getAttribute('href')).toBe(sourceUrl)
      expect(link?.querySelectorAll('[data-play-mark]')).toHaveLength(marks)
      expect(others.map(slide => slide.querySelector('a'))).toEqual([
        null,
        null,
      ])
      expect(document.querySelectorAll('[data-play-mark]')).toHaveLength(marks)
    },
  )

  it('links no file of a link that starts with a clip, nor of a post', async () => {
    const view = await renderWithRouter(
      <ItemDetail item={{ ...video, ...filesOf(clip, poster) }} published />,
    )
    expect(slides().some(slide => slide.querySelector('a'))).toBe(false)
    view.unmount()
    await renderWithRouter(
      <ItemDetail item={{ ...post, ...filesOf(poster, clip) }} published />,
    )
    expect(slides().some(slide => slide.querySelector('a'))).toBe(false)
  })

  it('does not open the source when a drag starts on the cover', async () => {
    await renderWithRouter(
      <ItemDetail
        item={{ ...video, ...filesOf(poster, animation) }}
        published
      />,
    )
    const cover = elementOf(HTMLImageElement, slides()[0]?.querySelector('img'))
    // `fireEvent` is false when the event's default action was prevented.
    expect(fireEvent.dragStart(cover)).toBe(false)
    fireEvent.mouseDown(cover, { button: 0, clientX: 300 })
    fireEvent.mouseMove(document, { buttons: 1, clientX: 200 })
    fireEvent.mouseUp(document, { clientX: 200 })
    expect(cover.closest('a')).toBeTruthy()
    expect(fireEvent.click(cover)).toBe(false)
  })
})
