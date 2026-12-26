import { expect, it } from 'vitest'
import { itemVideoLink, videoLink } from '@/lib/items/video-link'

const youtube = {
  site: 'YouTube',
  url: 'https://www.youtube.com/watch?v=kPr2ZfWJlbE',
}

it.each([
  'https://www.youtube.com/watch?v=kPr2ZfWJlbE&t=42',
  'https://m.youtube.com/watch?v=kPr2ZfWJlbE',
  'https://youtu.be/kPr2ZfWJlbE?si=share',
  'https://www.youtube.com/shorts/kPr2ZfWJlbE',
  'https://youtube.com/live/kPr2ZfWJlbE?feature=share',
])('recognizes the YouTube video at %s', url => {
  expect(videoLink(new URL(url))).toEqual(youtube)
})

it.each([
  ['https://vimeo.com/76979871', 'https://vimeo.com/76979871'],
  [
    'https://vimeo.com/76979871/ab12cd34',
    'https://vimeo.com/76979871/ab12cd34',
  ],
  [
    'https://player.vimeo.com/video/76979871?h=ab12cd34&autoplay=1',
    'https://player.vimeo.com/video/76979871?h=ab12cd34',
  ],
])('recognizes the Vimeo video at %s', (source, url) => {
  expect(videoLink(new URL(source))).toEqual({ site: 'Vimeo', url })
})

it.each([
  'https://www.youtube.com/@channel',
  'https://www.youtube.com/shorts/',
  'https://www.youtube.com/playlist?list=PL1',
  'https://vimeo.com/features',
  'https://notyoutube.com/watch?v=kPr2ZfWJlbE',
  'https://example.com/watch?v=kPr2ZfWJlbE',
])('finds no video at %s', url => {
  expect(videoLink(new URL(url))).toBeNull()
})

it('finds no video in a link item without a source', () => {
  expect(itemVideoLink({ sourceUrl: null, type: 'link' })).toBeNull()
})
