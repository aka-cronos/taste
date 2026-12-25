import { vi } from 'vitest'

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

/** Stubs `navigator.clipboard.writeText` (and optionally `navigator.share`). */
export function stubClipboard(
  writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(),
  extra?: Partial<Navigator>,
) {
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText },
    ...extra,
  })
  return writeText
}
