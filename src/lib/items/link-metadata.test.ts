// @vitest-environment node
import { expect, it } from 'vitest'
import { pageMetadata, parseHtmlMetadata } from '@/lib/items/link-metadata'

it('uses decoded Open Graph metadata with regular and Twitter fallbacks', () => {
  expect(
    pageMetadata(
      new Map([
        ['og:title', 'Film & type'],
        ['description', 'A reference'],
        ['twitter:image', '/thumb.png'],
      ]),
      'Fallback',
    ),
  ).toEqual({
    cover: '/thumb.png',
    description: 'A reference',
    title: 'Film & type',
  })
  expect(pageMetadata(new Map(), ' Art &amp; type &#x1f3a8; ')).toEqual({
    cover: undefined,
    description: '',
    title: 'Art & type 🎨',
  })
  expect(pageMetadata(new Map(), '')).toMatchObject({ title: null })
})

it('bounds extracted metadata', () => {
  expect(
    pageMetadata(
      new Map([
        ['og:title', 'x'.repeat(600)],
        ['og:description', 'x'.repeat(11_000)],
      ]),
      '',
    ).title,
  ).toHaveLength(500)
  expect(
    pageMetadata(new Map([['description', 'x'.repeat(11_000)]]), '')
      .description,
  ).toHaveLength(10_000)
})

it('parses HTML meta tags and title while skipping comments and scripts', () => {
  const html = `
    <!doctype html>
    <html>
      <head>
        <!-- <meta property="og:title" content="Commented"> -->
        <script>const x = "<title>Fake</title><meta property='og:description' content='Bad'>"</script>
        <style>/* <title>Styled</title> */</style>
        <title>Fallback &amp; title</title>
        <meta content="First &amp; best > all" property="og:title">
        <meta property="og:title" content="Second">
        <meta name='description' content='Plain &#x2605; description'>
        <meta name=twitter:image content=/cover.png />
      </head>
    </html>
  `
  expect(parseHtmlMetadata(html)).toEqual({
    cover: '/cover.png',
    description: 'Plain ★ description',
    title: 'First & best > all',
  })
})
