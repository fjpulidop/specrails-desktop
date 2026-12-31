// A mission that another computer has, on the real mission surface: it is read here, and nothing is written in it
// until "Continue here". What was being written is never lost on the way.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiResponseError } from '../../../../lib/api-response'

const handlers = new Map<string, (message: unknown) => void>()
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (id: string, handler: (message: unknown) => void) => { handlers.set(id, handler) },
    unregisterHandler: (id: string) => { handlers.delete(id) },
    connectionStatus: 'connected',
  }),
}))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [{ id: 'p1', name: 'Shop', slug: 'shop', path: '/shop', provider: 'claude' }], activeProjectId: 'p1', setActiveProjectId: vi.fn() }) }))
vi.mock('../../../providers/hooks/useAvailableProviders', () => ({ useAvailableProviders: () => ({ available: { claude: true }, availableIds: ['claude'], issues: {}, launchDescriptors: {}, loading: false }) }))
vi.mock('../../../browser/context/WebViewModalContext', () => ({ useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: true }) }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const windows = vi.hoisted(() => ({ editable: true }))
vi.mock('../../context/MissionWindowsContext', async (original) => {
  const real = await original<typeof import('../../context/MissionWindowsContext')>()
  return { ...real, useMissionWindows: () => ({ ...real.useMissionWindows(), isEditable: () => windows.editable }) }
})
vi.mock('../../lib/agent-api', async (original) => ({
  ...await original<object>(),
  listAgentConversations: vi.fn(), getAgentConversation: vi.fn(), createAgentConversation: vi.fn(), patchAgentConversation: vi.fn(), sendAgentMessage: vi.fn(), uploadAgentAttachment: vi.fn(),
  listAgentAttachments: vi.fn(async () => []), listFavoriteAgentConversations: vi.fn(async () => []),
  getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
  getAvailableProviders: vi.fn(async () => ({ any: true, installed: ['claude'] })),
  getAgentActiveTurns: vi.fn(async () => ({ snapshotVersion: 1, capturedAt: new Date().toISOString(), turns: [] })),
  getAgentModels: vi.fn(async () => ({ models: [{ value: 'sonnet', label: 'Sonnet', default: true }], supportsImageInput: true, customModelAliases: false, efforts: ['low', 'high'] })),
}))

import * as agentApi from '../../lib/agent-api'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import { askableView, cloudView, fakeCloud, fakeOrders } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { UiModeProvider } from '../../../../context/UiModeContext'
import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { AgentWorkspaceProvider } from '../../context/AgentWorkspaceContext'
import { __clearComposerDrafts, composerDrafts, writeComposerDraft } from '../../lib/agent-composer-drafts'
import { AgentModeSurface } from '../AgentModeSurface'
import { editorText, inputEditor } from './editor-harness'

type Row = agentApi.AgentMessage
const office = { computerId: 'office', name: 'Office' }
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000 - 1_000).toISOString()
const row = (id: string, role: Row['role'], content: string, over: Partial<Row> = {}) => ({ id, conversation_id: 'c1', role, content, created_at: minutesAgo(60), ...over }) as Row
const HISTORY = [row('u1', 'user', 'Add an export'), row('a1', 'assistant', 'Which format?\n\n```options\n["CSV","PDF"]\n```')]
const PLAN = row('p1', 'system', JSON.stringify({ kind: 'mission-plan', title: 'Export', steps: [{ content: 'Read', status: 'completed' }, { content: 'Write', status: 'in_progress' }], source: 'todo-tool', at: '2026-12-23T10:00:00Z' }))
const refusal = (computer = 'Office') => new ApiResponseError('httpError', 409, 'mission-elsewhere', { error: 'mission-elsewhere', details: [computer] }, true)

/** What the server has now. */
const server = { elsewhere: undefined as agentApi.MissionElsewhere | undefined, pinned: null as string | null, messages: [] as Row[] }
let chat: ReturnType<typeof useAgentChat>
function Probe() { chat = useAgentChat(); return null }
const conversation = () => ({ id: 'c1', title: 'Export', provider: 'claude', model: null, session_id: 's1', pinned_project_id: server.pinned, archivedAt: null, reasoning_effort: null, created_at: '', updated_at: '', ...(server.elsewhere ? { elsewhere: server.elsewhere } : {}) }) as agentApi.AgentConversation
const changed = async () => { await act(async () => { for (const handler of [...handlers.values()]) handler({ type: 'agent_conversation_changed', conversationId: 'c1', timestamp: '' }) }) }
async function open() {
  render(<UiModeProvider initialMode="agent" persist={false}><AgentWorkspaceProvider><AgentChatProvider><AgentModeSurface /><Probe /></AgentChatProvider></AgentWorkspaceProvider></UiModeProvider>)
  await act(async () => { await chat.selectConversation('c1') })
  await waitFor(() => expect(chat.active?.id).toBe('c1'))
  await act(async () => {})
}
/** The cloud of the person: `continued` answers "Continue here", and the server has it here from then on. */
const cloud = (continued: () => { status?: number; body: Record<string, unknown> } = () => { server.elsewhere = undefined; return { body: {} } }, lastSeenAt = minutesAgo(120)) => {
  const view = cloudView()
  const others = globalThis.fetch
  const answers = fakeCloud({ ...view, computers: view.computers.map((computer) => (computer.id === 'office' ? { ...computer, lastSeenAt } : computer)) }, ({ method, path }) => (method === 'POST' && path === '/missions/c1/continue' ? continued() : undefined))
  const ofTheCloud = globalThis.fetch
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (String(url).includes('/api/cloud') ? ofTheCloud : others)(url, init)))
  return answers
}
/** The same, with an Office that does what is asked from here in this mission. */
const asking = () => {
  const orders = fakeOrders(askableView()), others = globalThis.fetch
  orders.asks = { last: 'a1', asks: [{ card: 'a1:options:0', options: ['CSV', 'PDF'], seen: 'S1' }] }
  fakeCloud(orders.view, (asked) => orders.answer(asked) ?? undefined)
  const ofTheCloud = globalThis.fetch
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (String(url).includes('/api/cloud') ? ofTheCloud : others)(url, init)))
  server.pinned = 'p1'
  return orders
}
const words = () => screen.getByTestId('mission-elsewhere-words')
const editor = () => screen.queryByRole('textbox')

beforeEach(() => {
  vi.clearAllMocks()
  handlers.clear()
  __clearComposerDrafts()
  windows.editable = true
  server.elsewhere = office
  server.pinned = null
  server.messages = HISTORY
  vi.mocked(agentApi.listAgentConversations).mockImplementation(async () => [conversation()])
  vi.mocked(agentApi.getAgentConversation).mockImplementation(async () => structuredClone({ conversation: conversation(), messages: server.messages }) as Awaited<ReturnType<typeof agentApi.getAgentConversation>>)
  vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: false })
})
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals() })

describe('a mission that is on another computer', () => {
  it('is read, with who has it in the place of the composer and its plan at hand', async () => {
    cloud()
    server.messages = [...HISTORY, PLAN]
    await open()
    expect(screen.getByText('Add an export')).toBeInTheDocument()
    expect(editor()).toBeNull()
    expect(within(screen.getByTestId('agent-composer-dock')).getByTestId('mission-elsewhere-strip')).toBeInTheDocument()
    expect(words()).toHaveTextContent('On Office')
    expect(screen.getByRole('button', { name: 'Continue here' })).toBeEnabled()
    expect(screen.getByTestId('agent-composer-plan')).toHaveTextContent('1/2')
  })

  it('offers nothing that would be done there: answers, going on after a limit', async () => {
    cloud()
    await open()
    expect(screen.queryByRole('button', { name: /CSV/ })).toBeNull()
    fireEvent.keyDown(screen.getByRole('log'), { key: '1', code: 'Digit1', altKey: true })
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
    server.messages = [...HISTORY, row('l1', 'system', JSON.stringify({ kind: 'usage-limit', provider: 'claude', resumeAt: new Date(Date.now() + 3_600_000).toISOString(), message: 'limit', at: minutesAgo(1) }))]
    await changed()
    expect(await screen.findByTestId('mission-usage-limit')).toBeInTheDocument()
    expect(screen.queryByTestId('mission-usage-limit-schedule')).toBeNull()
  })

  it('names the files that stayed there, and opens none', async () => {
    cloud()
    server.messages = [row('u1', 'user', 'Look at this', { remote_files: ['receipt.png'] }), row('a1', 'assistant', 'Here it is', { remote_files: ['export.csv'] })]
    await open()
    const chips = screen.getAllByTestId('remote-file')
    expect(chips.map((chip) => chip.title)).toEqual(['receipt.png: this file is on the computer it was attached on', 'export.csv: this file is on the computer it was attached on'])
    for (const chip of chips) expect(chip.closest('button, a')).toBeNull()
  })

  it('takes a message for its agent there and its answers, without being continued here', async () => {
    const orders = asking()
    await open()
    const there = within(screen.getByTestId('agent-composer-dock')).getByTestId('mission-orders')
    fireEvent.change(within(there).getByRole('textbox', { name: 'Message for its agent on Office' }), { target: { value: 'Go on' } })
    await waitFor(() => expect(screen.getByTestId('mission-order-send')).toBeEnabled())
    fireEvent.click(screen.getByTestId('mission-order-send'))
    await waitFor(() => expect(orders.sent).toEqual([expect.objectContaining({ kind: 'mission.send', item: 'mission/c1', seen: 'a1', text: 'Go on' })]))
    fireEvent.click(within(there).getByRole('button', { name: 'PDF' }))
    await waitFor(() => expect(orders.sent[1]).toMatchObject({ kind: 'mission.card', card: 'a1:options:0', answer: 1 }))
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
    expect(screen.getByTestId('mission-elsewhere-strip')).toBeInTheDocument()
    act(() => orders.settle({ state: 'done' }, 'o1'))
  })

  it('goes on here with what was being written for its agent there, and gets back what was sent and not done', async () => {
    const orders = asking()
    writeComposerDraft('c1', 'half a thought', [])
    await open()
    const there = screen.getByTestId('mission-order-text')
    fireEvent.change(there, { target: { value: 'Sent to Office' } })
    await waitFor(() => expect(screen.getByTestId('mission-order-send')).toBeEnabled())
    fireEvent.click(screen.getByTestId('mission-order-send'))
    await waitFor(() => expect(there).toHaveValue(''))
    fireEvent.change(there, { target: { value: 'and not sent' } })
    // However it comes: also when it was on its way here.
    server.elsewhere = undefined
    await act(async () => { chat.setMissionPlace!('c1', null) })
    const box = await screen.findByRole('textbox')
    expect(editorText(box)).toBe('half a thought\n\nand not sent')
    act(() => orders.settle({ state: 'refused', code: 'elsewhere' }))
    await waitFor(() => expect(editorText(box)).toBe('half a thought\n\nand not sent\n\nSent to Office'))
    // It is in one place only.
    await act(async () => { chat.setMissionPlace!('c1', office) })
    expect(screen.getByTestId('mission-order-text')).toHaveValue('')
    expect(composerDrafts.get('c1')).toBe('half a thought\n\nand not sent\n\nSent to Office')
  })

  /** Sends `text` there, and leaves it on its way until `answer` is called. */
  const sending = async (text: string) => {
    await waitFor(() => expect(screen.getByTestId('mission-order-text')).toBeInTheDocument())
    const others = globalThis.fetch, held = { answer: undefined as undefined | ((fails?: boolean) => void) }
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && String(url).endsWith('/orders') && await new Promise<boolean>((resolve) => { held.answer = (fails = false) => resolve(fails) })) return new Response('{"error":"offline"}', { status: 503 })
      return others(url, init)
    }))
    fireEvent.change(screen.getByTestId('mission-order-text'), { target: { value: text } })
    await waitFor(() => expect(screen.getByTestId('mission-order-send')).toBeEnabled())
    fireEvent.click(screen.getByTestId('mission-order-send'))
    await waitFor(() => expect(held.answer).toBeDefined())
    return held.answer!
  }
  const comesHere = async () => { server.elsewhere = undefined; await act(async () => { chat.setMissionPlace!('c1', null) }) }

  it.each([['leaves and is refused there', false], ['does not leave', true]])('has a message once in the composer when the mission comes while it is being sent, and it %s', async (_, fails) => {
    const orders = asking()
    await open()
    const answer = await sending('Go on')
    await comesHere()
    const box = await screen.findByRole('textbox')
    expect(editorText(box)).toBe('')
    await act(async () => { answer(fails) })
    if (!fails) {
      expect(editorText(box)).toBe('')
      act(() => orders.settle({ state: 'refused', code: 'elsewhere' }))
    }
    await waitFor(() => expect(editorText(box)).toBe('Go on'))
  })

  /** A message left from here, the mission came, and it is refused there now. */
  const refusedAfterItCame = async (between: () => void) => {
    const orders = asking()
    await open()
    const answer = await sending('Go on')
    await act(async () => { answer() })
    await comesHere()
    between()
    act(() => orders.settle({ state: 'refused', code: 'elsewhere' }))
    await act(async () => undefined)
  }

  it('gives a message back once this is the window that has the mission: before, it would be written over', async () => {
    windows.editable = false
    await refusedAfterItCame(() => undefined)
    expect(composerDrafts.get('c1')).toBeUndefined()
    // The other window gives the mission back, with what was in its composer.
    windows.editable = true
    act(() => writeComposerDraft('c1', 'draft of that window', []))
    await waitFor(() => expect(editorText(screen.getByRole('textbox'))).toBe('draft of that window\n\nGo on'))
  })

  it('gives a message back once the composer shows its draft again, and not a message of before', async () => {
    const box = () => screen.getByRole('textbox')
    await refusedAfterItCame(() => { fireEvent.keyDown(box(), { key: 'ArrowUp' }) })
    expect(editorText(box())).toBe('Add an export')
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    await waitFor(() => expect(editorText(box())).toBe('Go on'))
  })

  it('has the focus with the key of the composer, where there is something to write in', async () => {
    const chord = () => { const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }); act(() => { document.body.dispatchEvent(event) }); return event.defaultPrevented }
    const orders = asking()
    await open()
    expect(chord()).toBe(true)
    expect(screen.getByTestId('mission-order-text')).toHaveFocus()
    act(() => { screen.getByTestId('mission-order-text').blur(); orders.show({ orders: { ...orders.view.orders, ready: false } }) })
    expect(chord()).toBe(false)
  })

  it('says that nothing has arrived yet, instead of the screen of a new mission', async () => {
    cloud()
    server.messages = []
    await open()
    expect(screen.getByText('No messages have arrived from there yet.')).toBeInTheDocument()
    expect(screen.queryByTestId('mission-home-unstarted')).toBeNull()
  })
})

describe('continue here', () => {
  it('goes on at once when that computer is gone, with the draft in the composer and the focus on it', async () => {
    const asked = cloud()
    writeComposerDraft('c1', 'half a thought', [])
    await open()
    expect(screen.getByTestId('mission-elsewhere-note')).toHaveTextContent('What you were writing here is kept. That computer was last seen about 2 hours ago.')
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here')) })
    expect(asked.calls).toEqual([{ method: 'POST', path: '/missions/c1/continue', body: { told: [] } }])
    expect(screen.queryByTestId('mission-elsewhere-strip')).toBeNull()
    const box = await screen.findByRole('textbox')
    expect(editorText(box)).toBe('half a thought')
    await waitFor(() => expect(box).toHaveFocus())
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(agentApi.sendAgentMessage).toHaveBeenCalledWith('c1', 'half a thought', expect.anything())
  })

  it('says what happens first when its agent is working there', async () => {
    const asked = cloud(undefined, minutesAgo(1))
    server.elsewhere = { ...office, workingSince: minutesAgo(3) }
    await open()
    expect(words()).toHaveTextContent('On Office · 3 min')
    expect(words().parentElement).toHaveTextContent('Working on Office')
    fireEvent.click(screen.getByTestId('continue-here'))
    const dialog = await screen.findByTestId('continue-here-dialog')
    expect(dialog).toHaveTextContent('Office stops writing in it as soon as it finds out.')
    expect(dialog).toHaveTextContent('will be interrupted')
    expect(dialog).toHaveTextContent('starts from the messages, not from its exact memory')
    expect(dialog).toHaveTextContent('Changes that were not pushed to the repository stay on that computer.')
    expect(asked.calls).toEqual([])
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here-confirm')) })
    expect(asked.calls).toHaveLength(1)
    await waitFor(() => expect(editor()).toHaveFocus())
  })

  it('leaves the focus on the composer once the question has closed, not where it was before', async () => {
    cloud()
    server.elsewhere = { ...office, workingSince: minutesAgo(3) }
    await open()
    // A pressed button takes no focus in every browser: what had it keeps it, and the dialog gives it back.
    const before = screen.getAllByRole('button').find((button) => button !== screen.getByTestId('continue-here'))!
    act(() => { before.focus() })
    fireEvent.click(screen.getByTestId('continue-here'))
    const confirm = await screen.findByTestId('continue-here-confirm')
    const givenBack = vi.fn()
    before.addEventListener('focus', givenBack)
    await act(async () => { fireEvent.click(confirm) })
    await waitFor(() => expect(screen.queryByTestId('continue-here-dialog')).toBeNull())
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(before).toBeInTheDocument()
    expect(givenBack).not.toHaveBeenCalled()
    expect(editor()).toHaveFocus()
  })

  it('stays where it is when there is no connection, and says so', async () => {
    cloud(() => ({ status: 503, body: { error: 'offline' } }))
    await open()
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here')) })
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(String(vi.mocked(toast.error).mock.calls[0]![0])).toMatch(/connection/i)
    expect(words()).toHaveTextContent('On Office')
    expect(screen.getByTestId('continue-here')).toBeEnabled()
  })

  it('tells that yet another computer took it meanwhile', async () => {
    cloud(() => { server.elsewhere = { computerId: 'tower', name: 'Tower' }; return { status: 409, body: { error: 'mission-elsewhere', details: ['Tower'] } } })
    await open()
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here')) })
    await waitFor(() => expect(words()).toHaveTextContent('On Tower'))
    expect(vi.mocked(toast.error).mock.calls[0]![0]).toBe('Tower has continued this mission in the meantime.')
    expect(editor()).toBeNull()
  })
})

describe('losing it while it is open here', () => {
  it('gives way to who has it, keeps what was being written, and has it back later', async () => {
    cloud(undefined, minutesAgo(1))
    server.elsewhere = undefined
    await open()
    inputEditor(await screen.findByRole('textbox'), 'not sent yet')
    server.elsewhere = { ...office, workingSince: minutesAgo(0) }
    server.messages = [...HISTORY, row('u2', 'user', 'CSV', { created_at: minutesAgo(0) })]
    await changed()
    await waitFor(() => expect(words().parentElement).toHaveTextContent('Working on Office'))
    expect(editor()).toBeNull()
    expect(screen.getByTestId('mission-elsewhere-note')).toHaveTextContent('Office has continued this mission. What you were writing here is kept.')
    expect(composerDrafts.get('c1')).toBe('not sent yet')
    server.elsewhere = undefined
    await act(async () => { chat.setMissionPlace!('c1', null) })
    expect(editorText(await screen.findByRole('textbox'))).toBe('not sent yet')
  })

  it('a message sent in that moment goes back to the composer', async () => {
    cloud()
    server.elsewhere = undefined
    await open()
    vi.mocked(agentApi.sendAgentMessage).mockImplementation(async () => { server.elsewhere = office; throw refusal() })
    inputEditor(await screen.findByRole('textbox'), 'one more thing')
    await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }) })
    await waitFor(() => expect(words()).toHaveTextContent('On Office'))
    expect(composerDrafts.get('c1')).toBe('one more thing')
    expect(screen.queryByText('one more thing')).toBeNull()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('a file dropped in that moment is not said to be a failure', async () => {
    cloud()
    server.elsewhere = undefined
    await open()
    vi.mocked(agentApi.uploadAgentAttachment).mockImplementation(async () => { server.elsewhere = office; throw refusal() })
    const files = [new File(['x'], 'a.txt', { type: 'text/plain' }), new File(['y'], 'b.txt', { type: 'text/plain' })]
    await act(async () => { fireEvent.paste(await screen.findByRole('textbox'), { clipboardData: { files, getData: () => '' } }) })
    await waitFor(() => expect(words()).toHaveTextContent('On Office'))
    expect(agentApi.uploadAgentAttachment).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('follows what its agent goes on saying there, which comes written in the same message, with its plan after it', async () => {
    cloud()
    server.messages = [...HISTORY, PLAN]
    await open()
    const log = screen.getByRole('log')
    Object.defineProperties(log, { scrollHeight: { configurable: true, value: 2_000 }, clientHeight: { configurable: true, value: 400 } })
    log.scrollTo = (({ top }: ScrollToOptions) => { log.scrollTop = top! }) as typeof log.scrollTo
    server.messages = [HISTORY[0]!, row('a1', 'assistant', 'Which format?\n\nI take CSV.'), PLAN]
    await changed()
    expect(await screen.findByText('I take CSV.')).toBeInTheDocument()
    expect(log.scrollTop).toBe(2_000)
  })

  it('follows a message that comes whole, when the browser itself moves the view as it is drawn', async () => {
    cloud()
    await open()
    const log = screen.getByRole('log'), end = () => log.scrollHeight - log.clientHeight
    Object.defineProperties(log, { scrollHeight: { configurable: true, get: () => 1_000 + 100 * log.childElementCount }, clientHeight: { configurable: true, value: 400 } })
    log.scrollTo = (({ top }: ScrollToOptions) => { log.scrollTop = Math.min(top!, end()) }) as typeof log.scrollTo
    log.scrollTop = end()
    // It keeps in place what is on the screen, and says so before anything that React leaves for after the drawing.
    const browser = new MutationObserver(() => { log.dispatchEvent(new Event('scroll')) })
    browser.observe(log, { childList: true })
    server.messages = [...HISTORY, row('u2', 'user', 'In CSV, please')]
    for (const handler of [...handlers.values()]) handler({ type: 'agent_conversation_changed', conversationId: 'c1', timestamp: '' })
    expect(await screen.findByText('In CSV, please')).toBeInTheDocument()
    await act(async () => {})
    browser.disconnect()
    expect(log.scrollTop).toBe(end())
    expect(screen.queryByTestId('agent-jump-to-latest')).toBeNull()
  })

  it('does not move the person who is reading further up', async () => {
    cloud()
    await open()
    const log = screen.getByRole('log')
    Object.defineProperties(log, { scrollHeight: { configurable: true, value: 2_000 }, clientHeight: { configurable: true, value: 400 } })
    const scrollTo = vi.fn()
    log.scrollTo = scrollTo as typeof log.scrollTo
    log.scrollTop = 1_600
    fireEvent.wheel(log, { deltaY: -40 })
    log.scrollTop = 300
    fireEvent.scroll(log)
    const first = screen.getByText('Add an export')
    server.messages = [...HISTORY, row('u2', 'user', 'CSV', { created_at: minutesAgo(0) })]
    await changed()
    expect(await screen.findByText('CSV', { selector: '[data-mission-message="u2"] *' })).toBeInTheDocument()
    expect(log.scrollTop).toBe(300)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(screen.getByText('Add an export')).toBe(first)
    // Nor when it is continued here: the last message is theirs, but it was written there.
    server.elsewhere = undefined
    await act(async () => { chat.setMissionPlace!('c1', null) })
    await screen.findByRole('textbox')
    expect(log.scrollTop).toBe(300)
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

describe('a mission that is here, written in from another computer', () => {
  it('says where each message was written: the ones it had, the one that starts and the one that gets into a turn', async () => {
    fakeOrders(askableView())
    server.elsewhere = undefined
    server.messages = [row('u1', 'user', 'From here'), row('u2', 'user', 'From there', { by_order: 'office' }), row('a1', 'assistant', 'Fine.')]
    await open()
    const send = async (message: object) => { await act(async () => { for (const handler of [...handlers.values()]) handler({ conversationId: 'c1', timestamp: new Date().toISOString(), ...message }) }) }
    const from = () => screen.getAllByTestId('message-sent-from').map((label) => label.textContent)
    expect(from()).toEqual(['Sent from Office'])
    await send({ type: 'agent_input_started', queueId: 'q1', messageId: 'u3', text: 'Go on', byOrder: 'office' })
    await send({ type: 'agent_steered', queueId: 'q2', messageId: 'u4', text: 'And this', byOrder: 'phone' })
    await send({ type: 'agent_steered', queueId: 'q3', messageId: 'u5', text: 'From here too' })
    expect(from()).toEqual(['Sent from Office', 'Sent from Office', 'Sent from another computer'])
  })
})
