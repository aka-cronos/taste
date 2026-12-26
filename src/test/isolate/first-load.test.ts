import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { beforeAll, expect, it } from 'vitest'
import { ROOT, startColdIsolate } from '@/test/isolate/start'

/*
 * What a visitor's browser downloads to show the gallery, read from the HTML
 * the production build answers.
 */

const BUDGET_KIB = 230
const CLIENT = join(ROOT, 'dist/client')
const SCRIPT = /\/assets\/[^"'\s]+\.js/gu
const STATIC_IMPORT = /(?:from|import)\s*["']\.\/(?<file>[^"']+\.js)["']/gu
const STYLES = /\/assets\/[^"]+\.css/u
const HREF = /href="(?<href>[^"]+)"/u

/** Text that only the code of each panel holds. */
const LEFT_OUT = {
  'add form': 'Publish item',
  'auth client': 'better-auth.message',
  carousel: 'Previous slide',
  'item drawer': 'This item is no longer available.',
  'item editor': 'Item permanently deleted.',
  Settings: 'Signed in as',
  toaster: 'data-sonner-toaster',
}

const readClient = (path: string) => readFile(join(CLIENT, path), 'utf8')

let html: string
let scripts: Map<string, string>

/** The scripts the HTML names, and whatever those import statically. */
async function firstLoadScripts() {
  const found = new Map<string, string>()
  const queue: string[] = html.match(SCRIPT) ?? []
  for (const path of queue) {
    if (!found.has(path)) {
      // biome-ignore lint/performance/noAwaitInLoops: each file adds to the queue
      const code = await readClient(path)
      found.set(path, code)
      for (const { groups } of code.matchAll(STATIC_IMPORT)) {
        queue.push(`/assets/${groups?.file}`)
      }
    }
  }
  return found
}

beforeAll(async () => {
  await using isolate = await startColdIsolate()
  html = (await isolate.fetch('/')).body
  scripts = await firstLoadScripts()
}, 30_000)

it(`loads at most ${BUDGET_KIB} KiB of JavaScript`, () => {
  expect(scripts.size).toBeGreaterThan(1)
  const sizes = [...scripts].map(
    ([path, code]) => [path, gzipSync(code, { level: 9 }).length] as const,
  )
  const kib = sizes.reduce((sum, [, size]) => sum + size, 0) / 1024
  expect(kib, JSON.stringify(sizes, null, 2)).toBeLessThanOrEqual(BUDGET_KIB)
})

it.each(Object.entries(LEFT_OUT))('leaves out the %s', async (_name, text) => {
  const files = (await readdir(join(CLIENT, 'assets'))).filter(file =>
    file.endsWith('.js'),
  )
  const holders: string[] = []
  for (const file of files) {
    // biome-ignore lint/performance/noAwaitInLoops: a few small local files
    if ((await readClient(`assets/${file}`)).includes(text)) {
      holders.push(`/assets/${file}`)
    }
  }
  // Text that is gone from the build would prove nothing.
  expect(holders).not.toEqual([])
  expect(holders.filter(path => scripts.has(path))).toEqual([])
})

it('preloads the Latin font file the styles use', async () => {
  const preloads = [...html.matchAll(/<link[^>]*as="font"[^>]*>/gu)]
  expect(preloads).toHaveLength(1)
  const tag = preloads[0]?.[0] ?? ''
  expect(tag).toContain('rel="preload"')
  expect(tag.toLowerCase()).toContain('crossorigin="anonymous"')
  const font = tag.match(HREF)?.groups?.href ?? ''
  expect(font).toContain('geist-latin-wght-normal')
  const styles = html.match(STYLES)?.[0] ?? ''
  expect(await readClient(styles)).toContain(font)
})
