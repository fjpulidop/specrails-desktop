import { afterEach, expect, it, vi } from 'vitest'
import { act, render, screen } from '../../../../test-utils'
import { AgentMessage } from '../AgentMessage'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('gives the focus to the frame of a table that does not fit, so that the arrows move it, and to no other', () => {
  const told = new Map<Element, () => void>()
  vi.stubGlobal('ResizeObserver', class {
    private readonly mine: Element[] = []
    constructor(private readonly say: () => void) {}
    observe(node: Element) { this.mine.push(node); told.set(node, this.say) }
    unobserve() {}
    disconnect() { for (const node of this.mine) told.delete(node) }
  })
  let holds = 400
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(() => holds)
  const { unmount } = render(<AgentMessage role="assistant" content={'| Pitch | Price |\n| - | - |\n| 1 | 14 |'} />)
  const table = screen.getByRole('table'), frame = table.parentElement!
  const grows = (width: number) => act(() => { holds = width; told.get(table)?.() })

  // Half a pixel of its own is not a table that moves.
  for (const width of [400, 401]) {
    grows(width)
    expect(frame).not.toHaveAttribute('tabindex')
    expect(screen.queryByRole('group')).toBeNull()
  }
  // A row with a longer word arrives.
  grows(900)
  expect(screen.getByRole('group', { name: 'Wide table, scrolls sideways' })).toBe(frame)
  frame.focus()
  expect(frame).toHaveFocus()
  // The window gets wider: also the frame is looked at.
  act(() => { holds = 400; told.get(frame)?.() })
  expect(screen.queryByRole('group')).toBeNull()

  unmount()
  expect(told.size).toBe(0)
})
