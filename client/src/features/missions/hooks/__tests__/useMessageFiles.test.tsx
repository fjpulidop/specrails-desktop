import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentAttachment, AgentMessage, AgentPendingMessage } from '../../lib/agent-api'

const listAgentAttachments = vi.hoisted(() => vi.fn())
vi.mock('../../lib/agent-api', () => ({ listAgentAttachments }))

import { useMessageFiles } from '../useMessageFiles'

const file = (id: string) => ({ id, filename: `${id}.png`, mimeType: 'image/png', size: 10 }) as AgentAttachment
const row = (id: string, ids: string[], attachments?: AgentAttachment[]) => ({ id, attachment_ids: ids, ...(attachments ? { attachments } : {}) }) as AgentMessage
const opened = (rows: AgentMessage[], queued: AgentPendingMessage[] = []) => renderHook((of: { rows: AgentMessage[]; queued: AgentPendingMessage[] }) => {
  const filesOf = useMessageFiles('m1', of.rows, of.queued)
  return [...of.rows.map((one) => filesOf(one.attachment_ids, one.attachments)), ...of.queued.map((one) => filesOf(one.attachmentIds, one.attachments))].map((files) => files.map(({ id }) => id))
}, { initialProps: { rows, queued } })

describe('what the files of each message are', () => {
  beforeEach(() => { listAgentAttachments.mockReset().mockResolvedValue([file('a'), file('b')]) })

  it('is what the message says, also of one whose file is gone', () => {
    expect(opened([row('1', ['a', 'gone'], [file('a')]), row('2', [])]).result.current).toEqual([['a'], []])
    expect(listAgentAttachments).not.toHaveBeenCalled()
  })

  it('is not forgotten when the message that was sent waits, and then has its row', () => {
    const waiting = { queueId: 'q1', text: 'Look', attachmentIds: ['a'], attachments: [file('a')] }
    const { result, rerender } = opened([], [waiting])
    expect(result.current).toEqual([['a']])
    rerender({ rows: [row('1', ['a'])], queued: [] })
    expect(result.current).toEqual([['a']])
    expect(listAgentAttachments).not.toHaveBeenCalled()
  })

  it('is asked for once when a message comes without saying it', async () => {
    const { result, rerender } = opened([row('1', ['a'], [file('a')]), row('2', ['b', 'gone'])])
    expect(result.current).toEqual([['a'], []])
    await waitFor(() => expect(result.current).toEqual([['a'], ['b']]))
    rerender({ rows: [row('2', ['b', 'gone']), row('3', [])], queued: [] })
    await act(async () => {})
    expect(result.current).toEqual([['b'], []])
    expect(listAgentAttachments.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it('is nothing when it cannot be known', async () => {
    listAgentAttachments.mockRejectedValue(new Error('offline'))
    const { result } = opened([row('1', ['a'])])
    await act(async () => {})
    expect(result.current).toEqual([[]])
  })
})
