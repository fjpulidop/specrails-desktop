/**
 * Regressions introduced (and fixed) around the live streaming store:
 * a turn that a stale prefetch brings back, a message that flickers as it ends,
 * interactive cards in old rows during a turn, the height of old rows and a restored
 * scroll, and optimistic rows surviving a background revalidation.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect, type ReactNode } from 'react'
import { render, cleanup, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const wsHandlers = new Map<string, (msg: unknown) => void>()
const wsHandler = (msg: unknown) => { for (const fn of [...wsHandlers.values()]) fn(msg) }
vi.mock('../../../../hooks/useSharedWebSocket', async original => ({
  ...await original<typeof import('../../../../hooks/useSharedWebSocket')>(),
  useSharedWebSocket: () => ({
    registerHandler: (id: string, fn: (m: unknown) => void) => { wsHandlers.set(id, fn) },
    unregisterHandler: (id: string) => { wsHandlers.delete(id) },
    connectionStatus: 'connected',
  }),
}))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn() }),
}))
vi.mock('../../../../context/UiModeContext', () => ({
  useUiMode: () => ({ uiMode: 'agent', requestedMode: 'agent', isPending: false, setUiMode: vi.fn(), toggleUiMode: vi.fn() }),
}))
vi.mock('../../../providers/hooks/useAvailableProviders', () => ({
  useAvailableProviders: () => ({ available: { claude: true }, availableIds: ['claude'], issues: {}, launchDescriptors: {}, loading: false }),
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }) }))

const { CONVS, state } = vi.hoisted(() => {
  const CONVS = ['c1', 'c2'].map((id) => ({
    id, title: `Mission ${id}`, provider: 'claude', model: null, session_id: null, pinned_project_id: null,
    created_at: '', updated_at: '',
  }))
  const state = {
    forkTitle: undefined as string | null | undefined,
    pinnedProjectId: null as string | null,
    transcripts: new Map<string, unknown[]>(),
    /** Resolves the NEXT snapshot read of a conversation (manual control). */
    gates: new Map<string, { release: () => void }>(),
    gated: new Set<string>(),
    live: new Map<string, { isStreaming: boolean; streamingText: string }>(),
  }
  return { CONVS, state }
})
vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  const val = <T,>(value: T) => async () => value
  return {
    ...actual,
    listAgentConversations: vi.fn(val(CONVS)),
    createAgentConversation: vi.fn(async () => CONVS[0]),
    getAgentConversation: vi.fn(async (id: string) => {
      const snapshot = {
        conversation: { ...CONVS.find((c) => c.id === id)!, pinned_project_id: state.pinnedProjectId, ...(id === 'c1' && state.forkTitle !== undefined ? { forkSource: { conversationId: 'source', messageId: 'source-message', title: state.forkTitle } } : {}) },
        messages: state.transcripts.get(id) ?? [],
        pendingMessages: [],
        live: state.live.get(id),
      }
      if (state.gated.has(id)) {
        state.gated.delete(id)
        await new Promise<void>((resolve) => { state.gates.set(id, { release: resolve }) })
      }
      return snapshot
    }),
    sendAgentMessage: vi.fn(() => new Promise(() => {})),
    listAgentAttachments: vi.fn(val([])),
    fetchAgentAttachmentBlob: vi.fn(val(new Blob(['png'], { type: 'image/png' }))),
    patchAgentConversation: vi.fn(val(CONVS[0])),
    getMcpStatus: vi.fn(val({ enabled: true, running: true })),
    getAvailableProviders: vi.fn(val({ any: true, installed: ['claude'] })),
    getAgentActiveTurns: vi.fn(val({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: [] })),
    getMissionSubagents: vi.fn(val({ subagents: [], session: null })),
    getAgentModels: vi.fn(val({ models: [], supportsImageInput: true, customModelAliases: false, efforts: [] })),
    patchAgentMessageIntent: vi.fn(async () => ({ ok: true as const, intent: { kind: 'workspace-plan', proposalIndex: 0, status: 'dismissed', at: '' } })),
  }
})

vi.mock('../../lib/workspace-plan', async (orig) => ({
  ...await orig<typeof import('../../lib/workspace-plan')>(),
  // What approving would do: one repository to clone, nothing blocked.
  previewWorkspacePlan: vi.fn(async () => ({
    reason: 'The work needs this repository.',
    decided: false,
    preview: {
      project: { mode: 'create', name: 'Checkout' }, specId: null, cloneRoot: '/home/me/repos', canApply: true,
      repositories: [{ index: 0, name: 'web', url: 'acme/web', path: null, create: false, why: null, destination: '/home/me/repos/web', action: { kind: 'clone', destination: '/home/me/repos/web' }, selected: true }],
    },
  })),
}))

import { fetchAgentAttachmentBlob, patchAgentMessageIntent, sendAgentMessage } from '../../lib/agent-api'
import { AgentChatProvider, useAgentChat, retainOptimisticRows, placeOptimisticRows } from '../../context/AgentChatContext'
import { readMissionSelection } from '../MissionSelectionMenu'
import { AgentConversationView } from '../AgentConversationView'
import { useIsConversationStreaming } from '../../hooks/useAgentLive'
import { saveMissionScroll } from '../../lib/mission-view-state'
import { turnEvents } from '../../lib/__tests__/turn-events'

let chatApi: ReturnType<typeof useAgentChat> | null = null
function Capture() {
  const chat = useAgentChat()
  useEffect(() => { chatApi = chat })
  return null
}
let c2Streaming = false
function Probe() {
  c2Streaming = useIsConversationStreaming('c2')
  return null
}
function Shell({ children }: { children?: ReactNode }) {
  return (
    <AgentChatProvider>
      <Capture />
      <Probe />
      {children}
    </AgentChatProvider>
  )
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, timeout = 8000) {
  const t0 = performance.now()
  while (!cond()) {
    if (performance.now() - t0 > timeout) throw new Error('timeout')
    await tick(5)
  }
}
const row = (conv: string, i: number, role: 'user' | 'assistant', content: string) => ({
  id: `${conv}-m${i}`, conversation_id: conv, role, content, created_at: '2026-10-24T10:00:00.000Z',
})
const longTranscript = (conv: string, n: number, extra: Record<number, string> = {}) =>
  Array.from({ length: n }, (_, i) => row(conv, i, i % 2 ? 'assistant' : 'user', extra[i] ?? `message ${i}`))

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false })
afterAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true })
beforeEach(() => {
  cleanup(); chatApi = null; c2Streaming = false
  wsHandlers.clear(); state.transcripts.clear(); state.gates.clear(); state.gated.clear(); state.live.clear()
  vi.clearAllMocks()
  state.forkTitle = undefined
  state.pinnedProjectId = null
})

async function boot(children?: ReactNode) {
  render(<Shell>{children}</Shell>)
  await until(() => chatApi !== null)
  await chatApi!.refreshConversations()
  await until(() => chatApi!.conversations.length === 2)
}

const PLAN_FENCE = '```workspace-plan\n' + JSON.stringify({ project: { mode: 'create', name: 'Checkout' }, repositories: [{ url: 'acme/web' }] }) + '\n```'

describe('selection eligibility', () => {
  it('[spec:mission-text-reuse/selection-actions-target-committed-transcript-text] rejects optimistic text before admission completes and creates no wrappers for hidden records', async () => {
    state.transcripts.set('c1', [row('c1', 0, 'user', 'Persisted text'), {
      ...row('c1', 1, 'assistant', JSON.stringify({ kind: 'spec-framing.committed' })), role: 'system',
    }])
    await boot(<AgentConversationView variant="inline" />)
    await chatApi!.selectConversation('c1')
    await until(() => document.querySelector('[data-mission-message="c1-m0"]') !== null)
    void chatApi!.send('Awaiting admission')
    await until(() => document.body.textContent?.includes('Awaiting admission') === true)
    const transcript = document.querySelector('[role="log"]')! as HTMLElement
    const findText = () => [...transcript.querySelectorAll('*')].find(element => element.firstChild?.nodeType === Node.TEXT_NODE && element.firstChild.textContent === 'Awaiting admission')?.firstChild
    await until(() => !!findText(), 1000)
    const text = findText()!
    const range = document.createRange()
    range.selectNodeContents(text)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    expect(readMissionSelection(transcript, selection)).toBeNull()
    expect(transcript.querySelector('[data-mission-message="c1-m1"]')).toBeNull()
    expect([...transcript.children].filter(element => !element.textContent?.trim())).toHaveLength(0)
    range.selectNodeContents([...transcript.querySelectorAll('div')].find(element => element.firstChild?.textContent === 'Persisted text')!.firstChild!)
    selection.removeAllRanges()
    selection.addRange(range)
    expect(readMissionSelection(transcript, selection)).toMatchObject({ throughMessageId: 'c1-m0', text: 'Persisted text' })
    selection.removeAllRanges()
  })
})

describe('a turn that is over', () => {
  it('a hover prefetch that resolves after the turn ended never revives the live state', async () => {
    state.transcripts.set('c2', longTranscript('c2', 4))
    state.live.set('c2', { isStreaming: true, streamingText: 'stale partial' })
    await boot()
    await chatApi!.selectConversation('c1')
    state.gated.add('c2')
    chatApi!.prefetchConversation?.('c2') // hover: the read is now in flight
    await until(() => state.gates.has('c2'))
    // The turn runs and ends while the read is still pending.
    const turn = turnEvents(wsHandler, 'c2')
    turn.say('hello')
    await until(() => c2Streaming)
    turn.close()
    turn.done()
    await until(() => !c2Streaming)
    // Click: the open shares the pending read; the old response lands afterwards.
    const opening = chatApi!.selectConversation('c2')
    await tick(20)
    state.gates.get('c2')!.release()
    await opening
    await until(() => chatApi?.active?.id === 'c2')
    await tick(150)
    expect(c2Streaming).toBe(false)
  })
})

describe('a message that is closed', () => {
  it('is the same element from its first word on, and is never off the screen', async () => {
    state.transcripts.set('c1', longTranscript('c1', 40))
    await boot(<AgentConversationView variant="inline" />)
    await chatApi!.selectConversation('c1')
    await until(() => chatApi?.active?.id === 'c1' && chatApi.messages.length === 40)
    await until(() => document.body.textContent?.includes('message 39') === true)
    const ANSWER = 'zzanswerzz'
    const turn = turnEvents(wsHandler, 'c1')
    turn.say(`First ${ANSWER} and`)
    await until(() => document.body.textContent?.includes(`First ${ANSWER} and`) === true)
    const paragraph = () => [...document.querySelectorAll('[role="log"] article p')].find((one) => one.textContent?.includes(ANSWER))
    const written = paragraph()
    expect(written).toBeDefined()
    const seen: string[] = []
    const observer = new MutationObserver(() => { seen.push(paragraph()?.textContent ?? '') })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    turn.say(' then some more')
    turn.close()
    await until(() => chatApi!.messages.some((m) => m.id === 'turn-1:1'))
    turn.call('tool-1', 'Read', { input: '{"file_path":"/repo/a.ts"}', kind: 'read' })
    turn.result('tool-1', 'x', { kind: 'read' })
    turn.closeWork()
    turn.done()
    await tick(400)
    observer.disconnect()
    expect(paragraph()).toBe(written)
    expect(written!.textContent).toBe(`First ${ANSWER} and then some more`)
    // It only grows.
    for (const [index, text] of seen.entries()) expect(text.startsWith(seen[index - 1] ?? `First ${ANSWER}`), text).toBe(true)
  })
})

describe('a picture that a text shows', () => {
  it('is seen as soon as the text says it, and is the same one when the text ends', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:court' })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => {} })
    const picture = { id: 'p1', filename: 'court.png', storedName: 's', mimeType: 'image/png', size: 9, addedAt: '', writtenAs: 'docs/court.png' }
    state.transcripts.set('c1', [row('c1', 0, 'user', 'How does it look?')])
    await boot(<AgentConversationView variant="inline" />)
    await chatApi!.selectConversation('c1')
    await until(() => chatApi?.active?.id === 'c1')
    const turn = turnEvents(wsHandler, 'c1')
    turn.say('This is it:\n\n![The court](docs/court.png)\n\n', undefined, { attachments: [picture] })
    const shown = () => document.querySelector('[role="log"] article img')
    await until(() => shown() !== null)
    const seen = shown()
    expect(seen).toHaveAttribute('src', 'blob:court')
    turn.say('The lines are white.')
    turn.close(undefined, undefined, { attachment_ids: ['p1'], attachments: [{ ...picture }] })
    turn.done()
    await until(() => document.body.textContent?.includes('The lines are white.') === true)
    await tick(300)
    expect(shown()).toBe(seen)
    expect(fetchAgentAttachmentBlob).toHaveBeenCalledTimes(1)
  })
})

describe('interactive cards in older rows during a turn', () => {
  it.each(['Original mission', null])('[spec:mission-text-reuse/inherited-history-cannot-launch-new-actions] shows source %s and keeps inherited cards and options inactive', async title => {
    state.forkTitle = title
    state.transcripts.set('c1', [
      { ...row('c1', 1, 'assistant', `Earlier question\n\n${PLAN_FENCE}\n\n\`\`\`options\n["Repeat action"]\n\`\`\``), source_message_id: 'source-message' }])
    await boot(<AgentConversationView variant="inline" />)
    await chatApi!.selectConversation('c1')
    await until(() => document.querySelector('[data-testid="workspace-plan-approve"]') !== null)
    expect(document.querySelector('[data-testid="mission-fork-origin"]')).toHaveTextContent(`Fork of ${title ?? 'Untitled'}`)
    expect(document.querySelector('[data-testid="mission-run-strip"]')).toBeNull()
    // The card is there to read, but none of its controls act in a copied history.
    const approve = document.querySelector<HTMLButtonElement>('[data-testid="workspace-plan-approve"]')!
    const dismiss = document.querySelector<HTMLButtonElement>('[data-testid="workspace-plan-dismiss"]')!
    expect(approve).toBeDisabled()
    expect(dismiss).toBeDisabled()
    await userEvent.click(dismiss)
    expect(patchAgentMessageIntent).not.toHaveBeenCalled()
    fireEvent.keyDown(document.querySelector('[data-mission-surface]')!, { key: '1', code: 'Digit1', altKey: true })
    expect(sendAgentMessage).not.toHaveBeenCalled()
  })

  it('stay disabled while the conversation streams, even many rows from the end', async () => {
    state.transcripts.set('c1', longTranscript('c1', 20, { 1: `Pick one\n\n${PLAN_FENCE}` }))
    await boot(<AgentConversationView variant="inline" />)
    await chatApi!.selectConversation('c1')
    const button = () => document.querySelector<HTMLButtonElement>('[data-testid="workspace-plan-approve"]')
    await until(() => button() !== null && !button()!.disabled)
    const turn = turnEvents(wsHandler, 'c1')
    turn.say('working')
    await until(() => button()!.disabled)
    turn.close()
    turn.done()
    await until(() => !button()!.disabled)
  })
})

describe('the rows of a conversation', () => {
  // A row whose height is a guess until it is near moves what is read when its turn comes: WebKit does not make up for it.
  it.each([['at its end', { top: 0, atBottom: true }], ['where it was left', { top: 500, atBottom: false }]])('have their own height from the start when it opens %s', async (_, scroll) => {
    state.transcripts.set('c1', longTranscript('c1', 120))
    saveMissionScroll('c1', scroll)
    await boot(<AgentConversationView variant="inline" />)
    await chatApi!.selectConversation('c1')
    await until(() => document.body.textContent?.includes('message 119') === true)
    await until(() => document.querySelectorAll('[data-mission-message]').length === 120)
    expect(document.querySelectorAll('[data-testid="mission-virtual-transcript"], [class*="content-visibility"], [style*="content-visibility"]')).toHaveLength(0)
  })
  it('come a few at a time above the newest ones', async () => {
    state.transcripts.set('c1', longTranscript('c1', 120))
    saveMissionScroll('c1', { top: 0, atBottom: true })
    await boot(<AgentConversationView variant="inline" />)
    const seen: number[] = []
    const watching = new MutationObserver(() => { seen.push(document.querySelectorAll('[data-mission-message]').length) })
    watching.observe(document.body, { childList: true, subtree: true })
    await chatApi!.selectConversation('c1')
    await until(() => document.querySelectorAll('[data-mission-message]').length === 120)
    watching.disconnect()
    const steps = [...new Set(seen)].filter((count) => count > 0)
    expect(steps).toEqual([24, 72, 120])
  })
})

describe('a long answer', () => {
  /** A window of 500 px, and each row as tall as the characters that are seen of it. */
  function layOut() {
    const log = document.querySelector<HTMLElement>('[role="log"]')!
    const rows = () => [...log.querySelectorAll<HTMLElement>('[data-row]')]
    const heightOf = (one: HTMLElement) => one.textContent!.length
    const heightTo = (one: HTMLElement | null) => rows().slice(0, one ? rows().indexOf(one) : undefined).reduce((sum, other) => sum + heightOf(other), 0)
    let top = 0
    Object.defineProperties(log, {
      clientHeight: { value: 500 },
      scrollHeight: { get: () => Math.max(500, heightTo(null)) },
      scrollTop: { get: () => Math.min(top, Math.max(0, heightTo(null) - 500)), set: (to: number) => { top = Math.max(0, Math.min(to, heightTo(null) - 500)) } },
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, this.dataset.row ? heightTo(this) - log.scrollTop : 0, 800, 0)
    })
    const rowOf = (messageId: string) => log.querySelector<HTMLElement>(`[data-row="${messageId}"]`)!
    return { log, topOf: (messageId: string) => heightTo(rowOf(messageId)), rest: () => log.scrollHeight - log.clientHeight - log.scrollTop }
  }
  const button = () => document.querySelector('[data-testid="agent-jump-to-latest"]')
  const ANSWER = 'word '.repeat(200).trim()
  async function open() {
    state.transcripts.set('c1', longTranscript('c1', 40))
    saveMissionScroll('c1', { top: 0, atBottom: true })
    await boot(<AgentConversationView variant="inline" />)
    await chatApi!.selectConversation('c1')
    await until(() => document.querySelectorAll('[data-row]').length === 40)
    return { ...layOut(), turn: turnEvents(wsHandler, 'c1') }
  }
  afterEach(() => { vi.restoreAllMocks() })

  it('that comes whole leaves one at its first line, with the way to its end', async () => {
    const { log, topOf, turn } = await open()
    turn.say('First, the notes.', 'turn-1:1')
    turn.close('turn-1:1')
    turn.call('t1', 'Read', { kind: 'read' })
    turn.result('t1', 'x', { kind: 'read' })
    turn.closeWork()
    turn.say(ANSWER, 'turn-1:2')
    turn.close('turn-1:2')
    turn.done()
    await until(() => button() !== null)
    expect(log.scrollTop).toBe(topOf('turn-1:2'))
    await until(() => document.querySelector('[data-row="turn-1:2"]')!.textContent!.includes(ANSWER))
    await tick(100)
    expect(log.scrollTop).toBe(topOf('turn-1:2'))
    expect(button()).toHaveAccessibleName('Go to the end')
  })

  it('that comes bit by bit is followed to its end', async () => {
    const { rest, turn } = await open()
    for (let at = 0; at < ANSWER.length; at += 40) {
      turn.say(ANSWER.slice(at, at + 40))
      await tick(45)
    }
    turn.close()
    turn.done()
    await until(() => document.querySelector('[data-row="turn-1:1"]')!.textContent!.includes(ANSWER))
    await tick(100)
    expect(rest()).toBe(0)
    expect(button()).toBeNull()
  })
})

describe('optimistic rows and background revalidation', () => {
  const msg = (id: string, role: 'user' | 'assistant', content: string, extra: Record<string, unknown> = {}) => ({ id, conversation_id: 'c1', role, content, created_at: '', ...extra })
  it('matches a saved row to its optimistic bubble by the queue id the client sent', () => {
    const current = [msg('local-u-q1', 'user', 'hello')]
    expect(retainOptimisticRows(current, [msg('m9', 'user', 'hello', { queue_id: 'q1' })])).toEqual([])
    // Another message with the same words but a different queue id is a different message.
    expect(retainOptimisticRows(current, [msg('m9', 'user', 'hello', { queue_id: 'q0' })]).map((m) => m.id)).toEqual(['local-u-q1'])
  })
  it('an error note anchored to an optimistic bubble follows it to the saved row', () => {
    const err = { ...msg('err-1', 'assistant', 'failed'), client_after_id: 'local-u-q1' }
    const persisted = [msg('m1', 'user', 'a'), msg('m9', 'user', 'hello', { queue_id: 'q1' }), msg('m10', 'assistant', 'reply')]
    expect(placeOptimisticRows(persisted, [err]).map((m) => m.id)).toEqual(['m1', 'm9', 'err-1', 'm10'])
  })
  it('keeps unsent local rows and error notes the snapshot does not carry', () => {
    const current = [msg('m1', 'user', 'a'), msg('local-u-q1', 'user', 'pending'), msg('err-1', 'assistant', 'failed')]
    const persisted = [msg('m1', 'user', 'a')]
    expect(retainOptimisticRows(current, persisted).map((m) => m.id)).toEqual(['local-u-q1', 'err-1'])
  })
  it('drops a local row once its acknowledged server id is in the snapshot (no duplicate)', () => {
    const current = [msg('local-u-q1', 'user', 'hello')]
    const serverIdOf = (queueId: string) => (queueId === 'q1' ? 'm9' : undefined)
    expect(retainOptimisticRows(current, [msg('m9', 'user', 'hello')], serverIdOf)).toEqual([])
  })
  it('never matches by content: a repeated "ok" does not swallow the unsent one', () => {
    const current = [msg('local-u-q2', 'user', 'ok')]
    // The snapshot has an earlier, different "ok"; the second is still on its way.
    expect(retainOptimisticRows(current, [msg('m1', 'user', 'ok')]).map((m) => m.id)).toEqual(['local-u-q2'])
    expect(retainOptimisticRows(current, [msg('m1', 'user', 'ok')], () => undefined).map((m) => m.id)).toEqual(['local-u-q2'])
  })
  it('an error note goes back after the row it followed, not to the end', () => {
    const err = { ...msg('err-1', 'assistant', 'failed'), client_after_id: 'm1' }
    const persisted = [msg('m1', 'user', 'a'), msg('m2', 'assistant', 'b'), msg('m3', 'user', 'c')]
    const kept = retainOptimisticRows([err], persisted)
    expect(placeOptimisticRows(persisted, kept).map((m) => m.id)).toEqual(['m1', 'err-1', 'm2', 'm3'])
    // Without an anchor (or when it is gone) it appends, as before.
    expect(placeOptimisticRows(persisted, [msg('err-2', 'assistant', 'x')]).map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'err-2'])
  })
  it('keeps several optimistic rows anchored to the same row in order', () => {
    const a = { ...msg('err-1', 'assistant', 'one'), client_after_id: 'm1' }
    const b = { ...msg('err-2', 'assistant', 'two'), client_after_id: 'm1' }
    expect(placeOptimisticRows([msg('m1', 'user', 'a'), msg('m2', 'user', 'b')], [a, b]).map((m) => m.id)).toEqual(['m1', 'err-1', 'err-2', 'm2'])
  })
  it('a revalidation read keeps the bubble of a message still being sent', async () => {
    state.transcripts.set('c1', longTranscript('c1', 4))
    await boot(<AgentConversationView variant="inline" />)
    await chatApi!.selectConversation('c1')
    await until(() => chatApi?.active?.id === 'c1' && chatApi.messages.length === 4)
    void chatApi!.send('still on its way')
    await until(() => chatApi!.messages.some((m) => m.id.startsWith('local-u-')))
    await chatApi!.selectConversation('c2')
    await until(() => chatApi?.active?.id === 'c2')
    await chatApi!.selectConversation('c1') // cached paint + background revalidate
    await tick(200)
    const mine = chatApi!.messages.filter((m) => m.content === 'still on its way')
    expect(mine).toHaveLength(1)
  })
  describe('a revalidation between the save and the acknowledgement', () => {
    async function startSend() {
      state.transcripts.set('c1', longTranscript('c1', 4))
      await boot(<AgentConversationView variant="inline" />)
      await chatApi!.selectConversation('c1')
      await until(() => chatApi?.active?.id === 'c1' && chatApi.messages.length === 4)
      let queueId = ''
      let reject!: (error: Error) => void
      let resolve!: (value: unknown) => void
      vi.mocked(sendAgentMessage).mockImplementationOnce(((_id: string, _text: string, opts?: { queueId?: string }) => {
        queueId = opts?.queueId ?? ''
        return new Promise((res, rej) => { resolve = res; reject = rej })
      }) as never)
      void chatApi!.send('saved already')
      await until(() => chatApi!.messages.some((m) => m.id.startsWith('local-u-')))
      // The server saved it (with the client's queue id) before the POST answered.
      state.transcripts.set('c1', [...longTranscript('c1', 4), { ...row('c1', 4, 'user', 'saved already'), id: 'srv-5', queue_id: queueId }])
      await chatApi!.selectConversation('c2')
      await until(() => chatApi?.active?.id === 'c2')
      await chatApi!.selectConversation('c1')
      await until(() => chatApi!.messages.some((m) => m.id === 'srv-5'))
      return { reject, resolve, queueId }
    }

    it('shows the message once while the acknowledgement is still pending', async () => {
      await startSend()
      await tick(100)
      expect(chatApi!.messages.filter((m) => m.content === 'saved already').map((m) => m.id)).toEqual(['srv-5'])
    })

    it('shows it once when the POST then fails after the save', async () => {
      const { reject } = await startSend()
      reject(new Error('network dropped'))
      await tick(100)
      expect(chatApi!.messages.filter((m) => m.content === 'saved already').map((m) => m.id)).toEqual(['srv-5'])
    })
  })
})
