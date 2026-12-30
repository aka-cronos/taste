import { fireEvent, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { GalleryGrid } from '@/components/gallery/gallery-grid'
import { ItemCard } from '@/components/gallery/item-card'
import { ItemDetail } from '@/components/gallery/item-detail'
import type { GalleryItem } from '@/lib/items/model'
import { listGallery } from '@/lib/items/server'
import { galleryQuery } from '@/lib/queries'
import { filesOf } from '@/test/item-files'
import { hydrateWithRouter, renderWithRouter } from '@/test/router'
import { setViewport } from '@/test/viewport'

/** The share button's name in either mode. */
const SHARE_NAME = /^(?:Share|Copy link)$/u

vi.mock('@/lib/items/server', () => ({ listGallery: vi.fn() }))

const renderGallery = () => {
  const query = galleryQuery({})
  return renderWithRouter(<GalleryGrid query={query} />, qc =>
    qc.prefetchInfiniteQuery(query),
  )
}

const hydrateGallery = (beforeHydrate?: (container: HTMLElement) => void) => {
  const query = galleryQuery({})
  return hydrateWithRouter(<GalleryGrid query={query} />, beforeHydrate, qc =>
    qc.prefetchInfiniteQuery(query),
  )
}

const base = {
  credit: null,
  description: '',
  image: null,
  media: [],
  note: null,
  publishedAt: 1,
  sourceUrl: null,
  tags: [],
  title: null,
} satisfies Partial<GalleryItem>

const image: GalleryItem = {
  ...base,
  credit: { label: 'Ana', url: 'https://ana.example/' },
  description: 'Orange disc poster',
  id: 'img',
  ...filesOf({
    height: 1200,
    kind: 'image',
    url: '/media/k/img.png',
    width: 900,
  }),
  sourceUrl: 'https://x.example/ana/1',
  tags: ['poster', 'warm'],
  type: 'image',
}

const link: GalleryItem = {
  ...base,
  credit: { label: 'blog.example', url: 'https://blog.example/grids' },
  description: 'Why grids keep coming back.',
  id: 'lnk',
  ...filesOf({
    height: 630,
    kind: 'image',
    url: '/media/k/cover.png',
    width: 1200,
  }),
  sourceUrl: 'https://blog.example/grids',
  title: 'The return of the grid',
  type: 'link',
}

const note: GalleryItem = {
  ...base,
  description: 'On restraint',
  id: 'nte',
  note: 'Fewer colors, more contrast.',
  title: 'Restraint',
  type: 'note',
}

describe('ItemCard', () => {
  it('renders an image with its credit and links to its detail view', async () => {
    await renderWithRouter(<ItemCard item={image} />)
    const card = screen.getByRole('link', { name: 'Orange disc poster' })
    expect(card.getAttribute('href')).toBe('/items/img')
    const img = within(card).getByRole('img')
    expect(img.getAttribute('src')).toBe('/media/k/img.png')
    expect(img.getAttribute('width')).toBe('900')
    expect(screen.getByText('Ana')).toBeTruthy()
  })

  it('renders a link card with cover, title and hostname, once', async () => {
    await renderWithRouter(<ItemCard item={link} />)
    const card = screen.getByRole('link', { name: 'The return of the grid' })
    expect(card.querySelector('img')?.getAttribute('src')).toBe(
      '/media/k/cover.png',
    )
    expect(screen.getAllByText('blog.example')).toHaveLength(1)
  })

  it('puts its Copy link button beside the link, revealed on hover or focus', async () => {
    await renderWithRouter(<ItemCard item={image} />)
    const card = screen.getByRole('link', { name: 'Orange disc poster' })
    const share = screen.getByRole('button', { name: 'Copy link' })
    // Buttons can't nest inside links.
    expect(card.contains(share)).toBe(false)
    // A wrapper beside the link carries the reveal; the button keeps its
    // own look.
    const reveal = share.parentElement
    expect(reveal?.parentElement).toBe(card.parentElement)
    expect(reveal?.classList.contains('pointer-events-none')).toBe(true)
    expect(reveal?.classList.contains('pointer-events-auto')).toBe(false)
    expect(reveal?.className).toContain('group-hover/card:pointer-events-auto')
    expect(reveal?.className).toContain(
      'group-focus-within/card:pointer-events-auto',
    )
    expect(reveal?.className).toContain('has-focus-visible:pointer-events-auto')
    expect(share.tabIndex).toBe(0)
    expect(share.hasAttribute('disabled')).toBe(false)
    expect(reveal?.className).toContain('opacity-0')
    expect(reveal?.className).toContain('group-hover/card:opacity-100')
    expect(reveal?.className).toContain('group-focus-within/card:opacity-100')
    expect(reveal?.className).toContain('has-focus-visible:opacity-100')
    expect(reveal?.className).toContain('[@media(hover:none)]:hidden')
    expect(share.className).not.toContain('shadow-sm')
  })

  it('renders a note card with its text', async () => {
    await renderWithRouter(<ItemCard item={note} />)
    const card = screen.getByRole('link', { name: 'Restraint' })
    expect(within(card).getByText('Fewer colors, more contrast.')).toBeTruthy()
  })

  it('caps card preview images at 2:3 centered cover for image and link cards, with or without stored dimensions', async () => {
    const unsizedImage: GalleryItem = {
      ...image,
      description: 'Tall book spine',
      id: 'tall-img',
      ...filesOf({
        height: null,
        kind: 'image',
        url: '/media/k/tall.png',
        width: null,
      }),
    }
    const unsizedLink: GalleryItem = {
      ...link,
      id: 'tall-lnk',
      ...filesOf({
        height: null,
        kind: 'image',
        url: '/media/k/tall-cover.png',
        width: null,
      }),
      title: 'Tall link cover',
    }

    const items = [image, link, unsizedImage, unsizedLink]
    const view = await renderWithRouter(
      <div>
        {items.map(item => (
          <ItemCard item={item} key={item.id} />
        ))}
      </div>,
    )
    const images = view.container.querySelectorAll('img')
    expect(images).toHaveLength(items.length)
    for (const img of images) {
      expect(img.parentElement?.classList.contains('@container')).toBe(true)
      expect(img.classList.contains('max-h-[150cqw]')).toBe(true)
      expect(img.classList.contains('object-cover')).toBe(true)
      expect(img.classList.contains('object-center')).toBe(true)
      expect(img.classList.contains('h-auto')).toBe(true)
      expect(img.classList.contains('w-full')).toBe(true)
    }
  })
})

/** The image item with a preview and a display version. */
const optimized: GalleryItem = {
  ...image,
  ...filesOf({
    displayUrl: '/media/k/img/display',
    height: 1200,
    kind: 'image',
    originalBytes: 4_200_000,
    previewUrl: '/media/k/img/preview',
    url: '/media/k/img.png',
    width: 900,
  }),
}
const ANY_ORIGINAL = /original/iu
const LOAD_ORIGINAL = /^Load original/u
const shownImage = () => screen.getByRole('img', { name: 'Orange disc poster' })

function Items() {
  const [item, setItem] = useState(optimized)
  return (
    <>
      <button
        onClick={() => setItem({ ...optimized, id: 'other' })}
        type='button'
      >
        Next
      </button>
      <ItemDetail item={item} published />
    </>
  )
}

describe('image versions', () => {
  it('shows the preview on cards', async () => {
    await renderWithRouter(<ItemCard item={optimized} />)
    expect(shownImage().getAttribute('src')).toBe('/media/k/img/preview')
  })

  it('shows the display version until the original is asked for', async () => {
    await renderWithRouter(<ItemDetail item={optimized} published />)
    expect(shownImage().getAttribute('src')).toBe('/media/k/img/display')
    fireEvent.click(
      screen.getByRole('button', { name: 'Load original (4.2 MB)' }),
    )
    expect(shownImage().getAttribute('src')).toBe('/media/k/img.png')
    expect(
      screen.getByRole('button', { name: 'Loading original…' }),
    ).toBeTruthy()
    fireEvent.load(shownImage())
    expect(screen.queryByRole('button', { name: ANY_ORIGINAL })).toBeNull()
    expect(shownImage().getAttribute('src')).toBe('/media/k/img.png')
  })

  it('goes back to the display version when the original fails', async () => {
    await renderWithRouter(<ItemDetail item={optimized} published />)
    fireEvent.click(screen.getByRole('button', { name: LOAD_ORIGINAL }))
    fireEvent.error(shownImage())
    expect(shownImage().getAttribute('src')).toBe('/media/k/img/display')
    expect(screen.getByRole('button', { name: LOAD_ORIGINAL })).toBeTruthy()
  })

  it('starts over with the display version of another item', async () => {
    await renderWithRouter(<Items />)
    fireEvent.click(screen.getByRole('button', { name: LOAD_ORIGINAL }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(shownImage().getAttribute('src')).toBe('/media/k/img/display')
  })

  it('keeps the button out of the link around a cover', async () => {
    await renderWithRouter(
      <ItemDetail
        item={{ ...link, image: optimized.image, media: optimized.media }}
        published
      />,
    )
    const button = screen.getByRole('button', { name: LOAD_ORIGINAL })
    expect(button.closest('a')).toBeNull()
  })

  it('offers no original when it is what shows already', async () => {
    await renderWithRouter(<ItemDetail item={image} published />)
    expect(screen.queryByRole('button', { name: LOAD_ORIGINAL })).toBeNull()
  })
})

describe('ItemDetail', () => {
  it('reserves the size an image will have before it loads', async () => {
    await renderWithRouter(<ItemDetail item={image} published />)
    const box = shownImage().parentElement
    expect(box?.style.getPropertyValue('--image-ratio')).toBe('0.75')
    expect(box?.style.getPropertyValue('--image-width')).toBe('900px')
    expect(box?.className).toContain('aspect-(--image-ratio)')
  })

  it('shows an image large with tags and a linked credit', async () => {
    await renderWithRouter(<ItemDetail item={image} published />)
    expect(
      screen
        .getByRole('img', { name: 'Orange disc poster' })
        .getAttribute('src'),
    ).toBe('/media/k/img.png')
    const tags = screen.getByRole('list', { name: 'Tags' })
    expect(
      within(tags)
        .getAllByRole('listitem')
        .map(li => li.textContent),
    ).toEqual(['poster', 'warm'])
    const credit = screen.getByRole('link', { name: 'Ana' })
    expect(credit.getAttribute('href')).toBe('https://ana.example/')
    expect(credit.getAttribute('rel')).toContain('noopener')
    expect(
      screen.getByRole('link', { name: 'x.example' }).getAttribute('href'),
    ).toBe('https://x.example/ana/1')
  })

  it.each(['Ana', 'x.example'])(
    'opens %s in a new tab without vouching for it',
    async name => {
      await renderWithRouter(<ItemDetail item={image} published />)
      const anchor = screen.getByRole('link', { name })
      expect(anchor.getAttribute('target')).toBe('_blank')
      expect(anchor.getAttribute('rel')).toBe('noopener noreferrer nofollow')
    },
  )

  it('shows a link preview that opens the original', async () => {
    await renderWithRouter(<ItemDetail item={link} published />)
    expect(
      screen.getByRole('heading', { name: 'The return of the grid' }),
    ).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Open link' }).getAttribute('href'),
    ).toBe('https://blog.example/grids')
    expect(
      screen.getByRole('link', { name: 'blog.example' }).getAttribute('href'),
    ).toBe('https://blog.example/grids')
  })

  it('shows a note with its description', async () => {
    await renderWithRouter(<ItemDetail item={note} published />)
    expect(screen.getByText('Fewer colors, more contrast.')).toBeTruthy()
    expect(screen.getByText('On restraint')).toBeTruthy()
  })

  it('offers Copy link on published items only', async () => {
    const view = await renderWithRouter(<ItemDetail item={note} published />)
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
    view.unmount()
    await renderWithRouter(<ItemDetail item={note} published={false} />)
    expect(screen.queryByRole('button', { name: SHARE_NAME })).toBeNull()
  })
})

describe('GalleryGrid', () => {
  it('says so when there is nothing to show', async () => {
    vi.mocked(listGallery).mockResolvedValue({ items: [], nextCursor: null })
    await renderGallery()
    expect(await screen.findByText('Nothing here yet.')).toBeTruthy()
  })

  it('mixes all item types and loads the next page on demand', async () => {
    const loadPage = vi.fn(() =>
      Promise.resolve({ items: [note], nextCursor: null }),
    )
    vi.mocked(listGallery)
      .mockResolvedValueOnce({ items: [image, link], nextCursor: 'next' })
      .mockImplementation(loadPage)
    await renderGallery()
    expect(await screen.findAllByRole('article')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByRole('link', { name: 'Restraint' })).toBeTruthy()
    expect(listGallery).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { cursor: 'next' } }),
    )
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })
})

it('keeps cards and their credits together when pagination changes the layout', async () => {
  const items = Array.from({ length: 6 }, (_, i) => ({
    ...image,
    description: `Image ${i}`,
    id: `image-${i}`,
  }))
  const loadPage = vi
    .fn()
    .mockResolvedValue({ items: items.slice(2), nextCursor: null })
  vi.mocked(listGallery)
    .mockResolvedValueOnce({ items: items.slice(0, 2), nextCursor: 'next' })
    .mockImplementation(loadPage)
  await renderGallery()
  const first = await screen.findByRole('link', { name: 'Image 0' })
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
  await screen.findByRole('link', { name: 'Image 5' })
  expect(screen.getByRole('link', { name: 'Image 0' })).toBe(first)
  expect(screen.getAllByRole('article')).toHaveLength(6)
  for (const article of screen.getAllByRole('article')) {
    expect(within(article).getByText('Ana')).toBeTruthy()
    expect(within(article).getByRole('link')).toBeTruthy()
  }
})

function columnsOf(container: HTMLElement) {
  return [
    ...container.querySelectorAll<HTMLElement>('[data-gallery-column]'),
  ].map(column =>
    within(column)
      .queryAllByRole('article')
      .map(article => within(article).getByRole('link').ariaLabel),
  )
}

const numbered = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    ...image,
    description: `Image ${i}`,
    id: `image-${i}`,
  }))

const LAYOUT = 'div:has(> [data-gallery-column])'

describe('GalleryGrid columns', () => {
  it.each([
    [2, 360],
    [3, 700],
    [4, 1100],
    [5, 1400],
  ])('fills all %i columns at %ipx, round-robin', async (count, width) => {
    setViewport(width)
    vi.mocked(listGallery).mockResolvedValue({
      items: numbered(6),
      nextCursor: null,
    })
    const { container } = await renderGallery()
    await screen.findByRole('link', { name: 'Image 5' })
    const columns = columnsOf(container)
    expect(columns).toHaveLength(count)
    columns.forEach((labels, column) => {
      expect(labels).toEqual(
        Array.from({ length: 6 }, (_, i) => i)
          .filter(i => i % count === column)
          .map(i => `Image ${i}`),
      )
    })
  })

  it('fills columns from the left when there are fewer items than columns', async () => {
    setViewport(1400)
    vi.mocked(listGallery).mockResolvedValue({
      items: numbered(3),
      nextCursor: null,
    })
    const { container } = await renderGallery()
    await screen.findByRole('link', { name: 'Image 2' })
    expect(columnsOf(container)).toEqual([
      ['Image 0'],
      ['Image 1'],
      ['Image 2'],
      [],
      [],
    ])
  })

  it('loads the first 12 images at once and the rest as they come near', async () => {
    const eager = Array.from({ length: 12 }, (_, i) => `Image ${i}`)
    vi.mocked(listGallery).mockResolvedValue({
      items: numbered(20),
      nextCursor: null,
    })
    let served: string[][] = []
    const { container } = await hydrateGallery(html => {
      served = [...html.querySelectorAll(LAYOUT)].map(layout =>
        [...layout.querySelectorAll('img:not([loading="lazy"])')]
          .map(img => img.getAttribute('alt') ?? '')
          .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
      )
    })
    expect(served).toEqual([eager, eager, eager, eager])
    expect(container.querySelectorAll('img[loading="lazy"]')).toHaveLength(8)
  })

  it('asks for the first 6 images before the others in every layout', async () => {
    vi.mocked(listGallery).mockResolvedValue({
      items: numbered(20),
      nextCursor: null,
    })
    const prioritized = (layout: Element) =>
      [...layout.querySelectorAll('img[fetchpriority]')]
        .map(
          img =>
            `${img.getAttribute('fetchpriority')} ${img.getAttribute('alt')}`,
        )
        .sort()
    const first = Array.from({ length: 6 }, (_, i) => `high Image ${i}`)
    let served: string[][] = []
    const { container } = await hydrateGallery(html => {
      served = [...html.querySelectorAll(LAYOUT)].map(prioritized)
    })
    expect(served).toEqual([first, first, first, first])
    expect(prioritized(container)).toEqual(first)
  })

  it('appends the next page round-robin without moving cards on screen', async () => {
    setViewport(1400)
    const items = numbered(8)
    vi.mocked(listGallery)
      .mockResolvedValueOnce({ items: items.slice(0, 5), nextCursor: 'next' })
      .mockResolvedValue({ items: items.slice(5), nextCursor: null })
    const { container } = await renderGallery()
    const first = await screen.findByRole('link', { name: 'Image 0' })
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await screen.findByRole('link', { name: 'Image 7' })
    expect(screen.getByRole('link', { name: 'Image 0' })).toBe(first)
    expect(columnsOf(container)).toEqual([
      ['Image 0', 'Image 5'],
      ['Image 1', 'Image 6'],
      ['Image 2', 'Image 7'],
      ['Image 3'],
      ['Image 4'],
    ])
  })
})

it('renders every layout on the server and hydrates the visible one in place', async () => {
  vi.mocked(listGallery).mockResolvedValue({
    items: numbered(6),
    nextCursor: null,
  })
  // The server can't know the viewport: it renders a layout per breakpoint
  // and CSS shows the one that fits.
  let served: Element[] = []
  const { container, errors } = await hydrateGallery(html => {
    served = [...html.querySelectorAll(LAYOUT)]
    setViewport(1100)
  })
  expect(
    served.map(
      layout => layout.querySelectorAll('[data-gallery-column]').length,
    ),
  ).toEqual([2, 3, 4, 5])
  expect(errors).toEqual([])
  // Hydration keeps the layout CSS showed, node for node, and drops the rest.
  const [, , lg] = served
  expect(lg?.className).toContain('lg:grid')
  expect([...container.querySelectorAll(LAYOUT)]).toEqual([lg])
  expect(container.querySelectorAll(LAYOUT)[0]).toBe(lg)
  expect(lg?.querySelectorAll('article')).toHaveLength(6)
})
