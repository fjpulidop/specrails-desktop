import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render } from '@testing-library/react'

const h = vi.hoisted(() => ({ active: null as { id: string } | null, tell: (_message: object): void => undefined, mode: 'agent' as 'agent' | 'kanban', openMission: vi.fn(), selectConversation: vi.fn(), openOn: vi.fn((pick: () => Promise<void>) => { void pick() }) }))
vi.mock('../../../../context/UiModeContext', () => ({ useUiMode: () => ({ uiMode: h.mode }) }))
vi.mock('../../context/AgentChatContext', () => ({ useAgentChat: () => ({ selectConversation: h.selectConversation, openOn: h.openOn, active: h.active }) }))
vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: (_id: string, handler: (message: object) => void) => { h.tell = handler }, unregisterHandler: vi.fn() }) }))
vi.mock('../../hooks/useOpenMission', () => ({ useOpenMission: () => h.openMission }))

import { requestOpenMission } from '../../../../lib/mission-events'
import { MissionOpenRequests } from '../MissionOpenRequests'

beforeEach(() => { h.openMission.mockClear(); h.selectConversation.mockClear(); h.openOn.mockClear() })

describe('MissionOpenRequests', () => {
  it('Mission mode shows the requested mission', () => {
    h.mode = 'agent'
    render(<MissionOpenRequests />)
    act(() => requestOpenMission('conv-1'))
    expect(h.openMission).toHaveBeenCalledWith('conv-1')
    expect(h.openOn).not.toHaveBeenCalled()
  })

  it('Board mode opens it in the floating agent panel; an empty request does nothing', () => {
    h.mode = 'kanban'
    const { unmount } = render(<MissionOpenRequests />)
    act(() => requestOpenMission('conv-2'))
    act(() => requestOpenMission(''))
    expect(h.selectConversation).toHaveBeenCalledTimes(1)
    expect(h.selectConversation).toHaveBeenCalledWith('conv-2')
    expect(h.openOn).toHaveBeenCalledTimes(1)
    unmount()
    act(() => requestOpenMission('conv-3'))
    expect(h.selectConversation).toHaveBeenCalledTimes(1)
  })

  it('follows the mission they have in front when it goes on in another one, and only that one', () => {
    h.active = { id: 'conv-1' }
    const moved = (conversationId: string, continuedIn?: string) => act(() => h.tell({ type: 'agent_conversation_changed', conversationId, continuedIn }))
    h.mode = 'agent'
    const { rerender } = render(<MissionOpenRequests />)
    moved('conv-9', 'conv-2'); moved('conv-1')
    expect(h.openMission).not.toHaveBeenCalled()
    moved('conv-1', 'conv-2')
    expect(h.openMission).toHaveBeenCalledWith('conv-2')
    // On the board nothing opens by itself: what the panel shows changes.
    h.mode = 'kanban'; rerender(<MissionOpenRequests />)
    moved('conv-1', 'conv-2')
    expect(h.selectConversation).toHaveBeenCalledWith('conv-2')
    expect(h.openOn).not.toHaveBeenCalled()
  })
})
