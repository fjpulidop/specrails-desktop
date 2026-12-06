import { act, fireEvent, render, screen } from '../../../../test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HOLD_MS, NewMissionButton, dropAt } from '../NewMissionButton'

const splitOpen = vi.fn()
const createAgentConversation = vi.fn(async () => ({ id: 'c-new' }))
vi.mock('../../context/MissionSplitViewsContext', () => ({ useMissionSplitViews: () => ({ open: splitOpen }) }))
vi.mock('../../context/MissionWindowsContext', () => ({ useMissionWindows: () => ({ available: false, detach: vi.fn() }) }))
vi.mock('../../context/AgentChatContext', () => ({ useAgentChat: () => ({ refreshConversations: vi.fn(async () => {}), selectConversation: vi.fn() }) }))
vi.mock('../../lib/agent-api', () => ({ createAgentConversation: (...args: unknown[]) => createAgentConversation(...(args as [])) }))

beforeEach(() => { splitOpen.mockClear(); createAgentConversation.mockClear() })
afterEach(() => { vi.useRealTimers() })

const renderButton = (onNewHere = vi.fn()) => ({ onNewHere, ...render(<NewMissionButton expanded projectId="p1" onNewHere={onNewHere} />) })
const pointer = (type: string, x = 10, y = 10, buttons = 1) => ({ clientX: x, clientY: y, pointerId: 1, button: 0, buttons, pointerType: 'mouse' })

it('a click starts a mission here, as before', () => {
  const { onNewHere } = renderButton()
  fireEvent.click(screen.getByRole('button', { name: 'New mission' }))
  expect(onNewHere).toHaveBeenCalledOnce()
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

it('the arrow opens the ways to open it; beside the mission in view creates one and splits', async () => {
  renderButton()
  fireEvent.click(screen.getByRole('button', { name: 'New mission options' }))
  const menu = screen.getByRole('menu', { name: 'New mission options' })
  expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['Open to the right', 'Open below'])
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Open to the right' })) })
  expect(createAgentConversation).toHaveBeenCalledWith(expect.objectContaining({ pinnedProjectId: 'p1' }))
  expect(splitOpen).toHaveBeenCalledWith('c-new', { side: 'right', beside: undefined, focusComposer: true })
})

it('a right-click and a held press open the same menu, and the held press is no click', () => {
  vi.useFakeTimers()
  const { onNewHere } = renderButton()
  fireEvent.contextMenu(screen.getByTestId('new-mission'))
  expect(screen.getByRole('menu')).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()

  const main = screen.getByRole('button', { name: 'New mission' })
  fireEvent.pointerDown(main, pointer('pointerdown'))
  act(() => { vi.advanceTimersByTime(HOLD_MS) })
  expect(screen.getByRole('menu')).toBeInTheDocument()
  fireEvent.pointerUp(main, pointer('pointerup', 10, 10, 0))
  fireEvent.click(main)
  expect(onNewHere).not.toHaveBeenCalled()
})

it('dropAt picks the pane under the pointer and the edge it is nearest to, previewing that half', () => {
  const pane = document.createElement('div')
  pane.dataset.splitPane = 'primary'
  document.body.append(pane)
  pane.getBoundingClientRect = () => ({ left: 100, top: 0, right: 500, bottom: 400, width: 400, height: 400, x: 100, y: 0, toJSON: () => ({}) })
  const original = document.elementsFromPoint
  document.elementsFromPoint = () => [pane]
  try {
    expect(dropAt(480, 200)).toEqual({ paneId: 'primary', side: 'right', rect: { left: 300, top: 0, width: 200, height: 400 } })
    expect(dropAt(300, 390)).toMatchObject({ side: 'down', rect: { left: 100, top: 200, width: 400, height: 200 } })
    expect(dropAt(110, 200)).toMatchObject({ side: 'left' })
    document.elementsFromPoint = () => []
    expect(dropAt(10, 10)).toBeNull()
  } finally {
    document.elementsFromPoint = original
    pane.remove()
  }
})
