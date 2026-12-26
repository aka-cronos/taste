import { onTestFinished, vi } from 'vitest'

const SLIDE_WIDTH = 400

function ignoreResizes() {
  return { disconnect: () => undefined, observe: () => undefined }
}

/**
 * Gives a carousel the layout jsdom lacks, which it finds its slides by, until
 * the test ends. It also needs the observers of `stubPlayback`.
 */
export function stubCarouselLayout() {
  vi.stubGlobal('ResizeObserver', vi.fn(ignoreResizes))
  const spies = [
    vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockReturnValue(SLIDE_WIDTH),
    vi
      .spyOn(HTMLElement.prototype, 'offsetLeft', 'get')
      .mockImplementation(function offsetLeft(this: HTMLElement) {
        return this.dataset.slot === 'carousel-item'
          ? [...(this.parentElement?.children ?? [])].indexOf(this) *
              SLIDE_WIDTH
          : 0
      }),
    // Without one, a carousel takes itself for hidden and ignores drags.
    vi
      .spyOn(HTMLElement.prototype, 'offsetParent', 'get')
      .mockReturnValue(document.body),
  ]
  onTestFinished(() => {
    for (const spy of spies) {
      spy.mockRestore()
    }
  })
}
