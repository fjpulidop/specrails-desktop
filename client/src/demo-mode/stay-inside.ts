/**
 * Bringing something into view moves everything around it that scrolls, and for the browser that
 * includes the page the demo is framed in: the page would jump while somebody reads it. In the demo
 * it moves only what scrolls inside the app.
 */
type Place = ScrollLogicalPosition

const scrolls = (style: string): boolean => style === 'auto' || style === 'scroll' || style === 'overlay'

/** How far a box has to move for something that goes from `from` to `to` to be where it was asked, inside one that goes from `start` to `end`. */
export function shift(place: Place, from: number, to: number, start: number, end: number): number {
  if (place === 'start') return from - start
  if (place === 'end') return to - end
  if (place === 'center') return (from + to) / 2 - (start + end) / 2
  if (from >= start && to <= end) return 0
  // The nearest edge; what is taller than its box shows its beginning.
  return from < start || to - from > end - start ? from - start : to - end
}

export function bringIntoView(element: Element, options?: boolean | ScrollIntoViewOptions): void {
  const { block = 'start', inline = 'nearest', behavior = 'auto' } = typeof options === 'object' ? options : { block: options === false ? 'end' as const : 'start' as const }
  let target = element.getBoundingClientRect()
  for (let box = element.parentElement; box; box = box.parentElement) {
    const style = getComputedStyle(box), across = scrolls(style.overflowX), down = scrolls(style.overflowY)
    if (!across && !down) continue
    const { left, top } = box.getBoundingClientRect(), x = left + box.clientLeft, y = top + box.clientTop
    const by = {
      left: across ? shift(inline, target.left, target.right, x, x + box.clientWidth) : 0,
      top: down ? shift(block, target.top, target.bottom, y, y + box.clientHeight) : 0,
    }
    const limit = (wanted: number, now: number, most: number): number => Math.min(Math.max(now + wanted, 0), Math.max(most, 0)) - now
    const moved = { left: limit(by.left, box.scrollLeft, box.scrollWidth - box.clientWidth), top: limit(by.top, box.scrollTop, box.scrollHeight - box.clientHeight) }
    if (moved.left || moved.top) box.scrollTo({ left: box.scrollLeft + moved.left, top: box.scrollTop + moved.top, behavior })
    // For the box around this one, it is already where it is going.
    target = new DOMRect(target.x - moved.left, target.y - moved.top, target.width, target.height)
  }
}

/** Installed before the app loads; `waitForVisitorToFocus` goes after it. */
export function stayInside(): void {
  Element.prototype.scrollIntoView = function (options) { bringIntoView(this, options) }
  const focus = HTMLElement.prototype.focus
  HTMLElement.prototype.focus = function (options) {
    focus.call(this, { ...options, preventScroll: true })
    if (!options?.preventScroll) bringIntoView(this, { block: 'nearest', inline: 'nearest' })
  }
}
