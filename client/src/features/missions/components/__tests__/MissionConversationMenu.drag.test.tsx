import { act, fireEvent, render, screen } from '../../../../test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MissionConversationMenu } from '../MissionConversationMenu'
import { dropAt } from '../SplitDropDrag'

const openBeside = vi.fn()
let primaryId: string | null = 'c-main'
vi.mock('../../context/MissionSplitViewsContext', () => ({
  useMissionSplitViews: () => ({ primaryId, primaryVisible: true, conversationIds: ['c-side'], open: vi.fn(), openBeside }),
}))
vi.mock('../../context/AgentChatContext', () => ({ useAgentChat: () => ({ active: { id: primaryId } }) }))
vi.mock('../../../../context/UiModeContext', () => ({ useUiMode: () => ({ uiMode: 'agent', toggleUiMode: vi.fn() }) }))

const pane = (id: string, box: { left: number; top: number; width: number; height: number }) => {
  const element = document.createElement('div')
  element.dataset.splitPane = id
  element.getBoundingClientRect = () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => ({}) })
  document.body.append(element)
  return element
}

const original = document.elementsFromPoint
let panes: HTMLElement[] = []
beforeEach(() => {
  openBeside.mockClear()
  primaryId = 'c-main'
  panes = [pane('primary', { left: 300, top: 0, width: 400, height: 400 }), pane('c-side', { left: 700, top: 0, width: 300, height: 400 })]
  document.elementsFromPoint = (x: number) => panes.filter((element) => {
    const box = element.getBoundingClientRect()
    return x >= box.left && x < box.right
  })
})
afterEach(() => {
  document.elementsFromPoint = original
  for (const element of panes) element.remove()
})

const renderRow = (id = 'c-other', onSelect = vi.fn()) => {
  render(<MissionConversationMenu conversationId={id} label="Fix the login"><button onClick={onSelect}>Open {id}</button></MissionConversationMenu>)
  return { row: screen.getByRole('button', { name: `Open ${id}` }), onSelect }
}
const press = (row: Element, x: number, y: number) => fireEvent.pointerDown(row, { clientX: x, clientY: y, button: 0, buttons: 1, pointerType: 'mouse' })
const drag = (row: Element, x: number, y: number) => fireEvent.pointerMove(row, { clientX: x, clientY: y, buttons: 1, pointerType: 'mouse' })
const moveTo = (x: number, y: number) => act(() => { window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y })) })
const release = (x: number, y: number) => act(() => { window.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y })) })

it('dragging a mission onto a pane previews the half it takes and opens it there; the drop is no click', () => {
  const { row, onSelect } = renderRow()
  press(row, 20, 20)
  drag(row, 40, 20)
  expect(screen.getByTestId('split-drag-ghost')).toHaveTextContent('Fix the login')
  moveTo(690, 200) // the main pane's right edge
  expect(screen.getByTestId('split-drop')).toHaveAttribute('data-side', 'right')
  expect(screen.getByTestId('split-drop')).toHaveTextContent('Open to the right')
  release(690, 200)
  expect(openBeside).toHaveBeenCalledWith('c-other', 'right', 'primary')
  expect(screen.queryByTestId('split-drag-ghost')).not.toBeInTheDocument()
  fireEvent.click(row)
  expect(onSelect).not.toHaveBeenCalled()
  fireEvent.click(row)
  expect(onSelect).toHaveBeenCalledOnce()
})

it('a short move stays a click, Escape cancels a drag, and a release off the missions opens nothing', () => {
  const { row, onSelect } = renderRow()
  press(row, 20, 20)
  drag(row, 23, 21)
  expect(screen.queryByTestId('split-drag-ghost')).not.toBeInTheDocument()
  fireEvent.click(row)
  expect(onSelect).toHaveBeenCalledOnce()

  press(row, 20, 20)
  drag(row, 60, 20)
  moveTo(500, 200)
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
  expect(screen.queryByTestId('split-drag-ghost')).not.toBeInTheDocument()
  release(500, 200)

  press(row, 20, 20)
  drag(row, 60, 20)
  release(100, 200)
  expect(openBeside).not.toHaveBeenCalled()
})

it('a mission open in a pane moves elsewhere but is no target for itself; the main pane\'s mission does not drag', () => {
  const { row } = renderRow('c-side')
  press(row, 20, 20)
  drag(row, 60, 20)
  moveTo(900, 200)
  expect(screen.queryByTestId('split-drop')).not.toBeInTheDocument()
  moveTo(310, 200)
  expect(screen.getByTestId('split-drop')).toHaveAttribute('data-side', 'left')
  release(310, 200)
  expect(openBeside).toHaveBeenCalledWith('c-side', 'left', 'primary')

  primaryId = 'c-main'
  const main = renderRow('c-main')
  press(main.row, 20, 20)
  drag(main.row, 80, 20)
  expect(screen.queryByTestId('split-drag-ghost')).not.toBeInTheDocument()
})

it('dropAt skips the excluded panes', () => {
  expect(dropAt(900, 200, ['c-side'])).toBeNull()
  expect(dropAt(900, 200)).toMatchObject({ paneId: 'c-side' })
})

it('Rename follows the split actions; a mission already in view offers only Rename', () => {
  const onRename = vi.fn()
  render(<MissionConversationMenu conversationId="c-other" label="Fix the login" onRename={onRename}><button>Open c-other</button></MissionConversationMenu>)
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Open c-other' }), { clientX: 20, clientY: 20 })
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Split view', 'Open to the right', 'Open below', 'Rename'])
  expect(screen.getByRole('separator')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
  expect(onRename).toHaveBeenCalledOnce()
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()

  render(<MissionConversationMenu conversationId="c-side" label="Side" onRename={onRename}><button>Open c-side</button></MissionConversationMenu>)
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Open c-side' }))
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rename'])
  expect(screen.queryByRole('separator')).not.toBeInTheDocument()
})

it('a press inside a field selects its text and never drags the row', () => {
  render(<MissionConversationMenu conversationId="c-other" label="Fix the login"><input aria-label="Name" /></MissionConversationMenu>)
  const field = screen.getByRole('textbox', { name: 'Name' })
  press(field, 20, 20)
  drag(field, 80, 20)
  expect(screen.queryByTestId('split-drag-ghost')).not.toBeInTheDocument()
})
