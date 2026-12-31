import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { useRowWithWords } from '../useRowWithWords'

const original = globalThis.ResizeObserver
let emit: (width: number) => void = () => {}
let rowWidth = 0

/** Three buttons with their words, or only their icons when the words do not fit. */
function Row({ words }: { words: string }) {
  const [ref, , fit] = useRowWithWords<HTMLDivElement>(words)
  return <div ref={ref} data-testid="row"><span data-width={fit ? words.length * 10 : 30}>{fit ? words : 'icons'}</span></div>
}

function measure(width: number): void {
  rowWidth = width
  globalThis.ResizeObserver = class {
    constructor(cb: ResizeObserverCallback) { emit = (w) => { rowWidth = w; cb([{ contentRect: { width: w } } as ResizeObserverEntry], this as unknown as ResizeObserver) } }
    observe() { emit(rowWidth) }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return { right: this.hasAttribute('data-width') ? Number(this.getAttribute('data-width')) : rowWidth } as DOMRect
  })
}

afterEach(() => { globalThis.ResizeObserver = original; vi.restoreAllMocks() })

describe('useRowWithWords', () => {
  it('takes the words away while they do not fit, and gives them back with the room they needed', () => {
    measure(200)
    render(<Row words="Filter Views Default New" />)
    const row = screen.getByTestId('row')
    expect(row).toHaveTextContent('icons')
    act(() => emit(239))
    expect(row).toHaveTextContent('icons')
    act(() => emit(240))
    expect(row).toHaveTextContent('Filter Views Default New')
  })

  it('measures again when the words change', () => {
    measure(200)
    const { rerender } = render(<Row words="Filter Views Default" />)
    const row = screen.getByTestId('row')
    expect(row).toHaveTextContent('Filter Views Default')
    rerender(<Row words="Filtern Ansichten Standard" />)
    expect(row).toHaveTextContent('icons')
    rerender(<Row words="Filter Views" />)
    expect(row).toHaveTextContent('Filter Views')
  })
})
