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

it('takes values only from meta tags outside comments, scripts and styles', () => {
  const html = `
    <!-- <title>Commented</title> --><meta name="description" content="After comment">
    <SCRIPT type="module">const a = '<meta property="og:image" content="/script.png">'</SCRIPT >
    <meta property="og:image" content="/cover.png">
    <style media="print">/* <meta property="og:title" content="Styled"> */</style
    ><title lang="en">Page <b>title</b></title>
    <svg><title>Icon</title></svg>
  `
  expect(parseHtmlMetadata(html)).toEqual({
    cover: '/cover.png',
    description: 'After comment',
    title: 'Page <b>title</b>Icon',
  })
})

it('reads quoted, multiline and repeated meta tags', () => {
  const html = `
    <metadata name="description" content="Another element"></metadata>
    <meta charset="utf-8"><META
      PROPERTY='og:title'
      CONTENT='A "quoted" > title'
    ><meta name="description" content="It's 5 > 4"/>
    <meta property="og:image" content="">
    <meta property="og:image" content="/first.png?a=1&amp;b=2">
    <meta property="og:image" content="/second.png">
  `
  expect(parseHtmlMetadata(html)).toEqual({
    cover: '/first.png?a=1&b=2',
    description: "It's 5 > 4",
    title: 'A "quoted" > title',
  })
})

it('returns empty metadata for HTML without meta tags or a title', () => {
  const empty = { cover: undefined, description: '', title: null }
  expect(parseHtmlMetadata('')).toEqual(empty)
  expect(parseHtmlMetadata('<p>Hello</p>')).toEqual(empty)
})
