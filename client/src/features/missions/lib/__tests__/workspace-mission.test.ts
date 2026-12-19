import { beforeEach, describe, expect, it, vi } from 'vitest'

const createAgentConversation = vi.fn(), sendAgentMessage = vi.fn()
vi.mock('../agent-api', () => ({ createAgentConversation: (...args: unknown[]) => createAgentConversation(...args), sendAgentMessage: (...args: unknown[]) => sendAgentMessage(...args) }))
vi.mock('../agent-chat-storage', () => ({ readLastTierLevel: () => 2 }))

import { OPEN_MISSION_EVENT } from '../../../../lib/mission-events'
import { startProjectMission } from '../workspace-mission'

let opened: string[]
beforeEach(() => {
  createAgentConversation.mockReset(); sendAgentMessage.mockReset(); opened = []
  createAgentConversation.mockResolvedValue({ id: 'conv-new' })
  sendAgentMessage.mockResolvedValue({ accepted: true })
  window.addEventListener(OPEN_MISSION_EVENT, ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener, { once: true })
})

describe('the mission of a project that was just created', () => {
  it('opens in that project and starts from the idea', async () => {
    expect(await startProjectMission('proj-9', '  A CLI that exports customers. ')).toBe('conv-new')
    expect(createAgentConversation).toHaveBeenCalledWith({ pinnedProjectId: 'proj-9', tierLevel: 2 })
    expect(opened).toEqual(['conv-new'])
    expect(sendAgentMessage).toHaveBeenCalledWith('conv-new', 'A CLI that exports customers.')
  })

  it('waits for the person when they gave no idea', async () => {
    await startProjectMission('proj-9', '   ')
    expect(opened).toEqual(['conv-new'])
    expect(sendAgentMessage).not.toHaveBeenCalled()
  })
})
