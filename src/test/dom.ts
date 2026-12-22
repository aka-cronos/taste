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
