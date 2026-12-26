import { onTestFinished, vi } from 'vitest'

/** The element as the type a test expects it to be; throws when it is not. */
export function elementOf<T extends Element>(
  type: new () => T,
  element: Element | null | undefined,
): T {
  if (!(element instanceof type)) {
    throw new Error(
      `Expected ${type.name}, found ${element?.tagName ?? 'nothing'}.`,
    )
  }
  return element
}

/** A promise whose `resolve` and `reject` handles are exposed to the test. */
export function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, reject, resolve }
}

/**
 * Gives `navigator` a clipboard (and optionally `share`) until the test ends.
 * jsdom has neither, and its other properties only work on the real object.
 */
export function stubClipboard(
  writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(),
  extra?: Partial<Navigator>,
) {
  const stubs = { clipboard: { writeText }, ...extra }
  for (const [name, value] of Object.entries(stubs)) {
    Object.defineProperty(navigator, name, { configurable: true, value })
  }
  onTestFinished(() => {
    for (const name of Object.keys(stubs)) {
      Reflect.deleteProperty(navigator, name)
    }
  })
  return writeText
}
