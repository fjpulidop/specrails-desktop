import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bringIntoView, shift, stayInside } from '../stay-inside'

/** A box of 100 × 100 at the origin with 1000 of content, and something in it 40 tall at `at`. */
function boxed(at: number) {
  const box = document.createElement('div'), item = document.createElement('button')
  box.style.overflowY = 'auto'
  box.append(item)
  document.body.replaceChildren(box)
  let top = 0
  Object.defineProperties(box, {
    clientHeight: { value: 100 }, clientWidth: { value: 100 }, scrollHeight: { value: 1000 }, scrollWidth: { value: 100 },
    scrollTop: { get: () => top, set: (value: number) => { top = value } },
  })
  box.scrollTo = ((to: ScrollToOptions) => { top = to.top! }) as typeof box.scrollTo
  box.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  item.getBoundingClientRect = () => new DOMRect(0, at - top, 100, 40)
  return { item, at: () => top }
}

describe('bringing something into view in the demo', () => {
  const { scrollIntoView } = Element.prototype, { focus } = HTMLElement.prototype
  // The test setup puts a stand-in over the browser's own, which lives in Element.
  const standIn = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  beforeEach(() => { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView') })
  afterEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView
    if (standIn) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', standIn)
    HTMLElement.prototype.focus = focus
    vi.restoreAllMocks()
  })

  it('moves the boxes of the app to where it was asked', () => {
    const { item, at } = boxed(500)
    bringIntoView(item, { block: 'center' })
    expect(at()).toBe(470)
    bringIntoView(item)
    expect(at()).toBe(500)
    bringIntoView(item, false)
    expect(at()).toBe(440)
    bringIntoView(item, { block: 'nearest' })
    expect(at()).toBe(440)
  })

  it('stops at the end of what there is', () => {
    const { item, at } = boxed(960)
    bringIntoView(item, { block: 'start' })
    expect(at()).toBe(900)
  })

  it('goes to the nearest edge, and to the beginning of what does not fit', () => {
    expect(shift('nearest', -20, 20, 0, 100)).toBe(-20)
    expect(shift('nearest', 90, 130, 0, 100)).toBe(30)
    expect(shift('nearest', 50, 250, 0, 100)).toBe(50)
  })

  it('never asks the browser, which would move the page around the demo', () => {
    const native = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => undefined)
    stayInside()
    const { item, at } = boxed(500)
    item.focus()
    expect(native).toHaveBeenCalledWith({ preventScroll: true })
    expect(at()).toBe(440)
    item.scrollIntoView({ block: 'start' })
    expect(at()).toBe(500)
    boxed(500).item.focus({ preventScroll: true })
    expect(at()).toBe(500)
  })
})
