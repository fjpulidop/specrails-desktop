import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
const createAgentConversation = vi.fn()
vi.mock('../../../../missions/lib/agent-api', () => ({ createAgentConversation: (...args: unknown[]) => createAgentConversation(...args) }))
const toastSuccess = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => toastSuccess(...args) } }))

const openExternalUrl = vi.fn(async () => true)
vi.mock('../../../../../lib/tauri-shell', async (original) => ({ ...await original<typeof import('../../../../../lib/tauri-shell')>(), openExternalUrl: (...args: unknown[]) => openExternalUrl(...args as []) }))

import { OPEN_MISSION_EVENT } from '../../../../../lib/mission-events'
import { shortTime } from '../../../../../lib/relative-time'
import { specChainsStore } from '../../../lib/spec-chains-store'
import { specRetries } from '../../../lib/spec-retries'
import { specStandingStore } from '../../../lib/spec-standing-store'
import type { SpecRecord, SpecStanding } from '../../../lib/spec-record'
import { bestRunPrimary, RunPrimaryScope, type RunPrimaryAction } from '../../../../missions/components/run-primary'
import { SpecPanel } from '../SpecPanel'
import { fakeServer, specRecord, standingOf, type Call } from './spec-panel-fixtures'

let opened: string[]
const hearOpen = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener
beforeEach(() => {
  specStandingStore.reset(); specChainsStore.reset(); specRetries.reset()
  notifyError.mockReset(); createAgentConversation.mockReset(); toastSuccess.mockReset()
  opened = []
  window.addEventListener(OPEN_MISSION_EVENT, hearOpen)
})
afterEach(() => { window.removeEventListener(OPEN_MISSION_EVENT, hearOpen) })

/** Renders the panel over a Spec that changes as the test says (`now.current`). */
async function panel(initial: SpecStanding, answer?: (call: Call, now: { current: SpecStanding }) => { status?: number; body?: unknown } | undefined, conversationId: string | null = null) {
  const now = { current: initial }
  const server = fakeServer(() => now.current, (call) => answer?.(call, now))
  render(<SpecPanel projectId="p1" specId={initial.record.id} conversationId={conversationId} />)
  await screen.findByTestId('spec-panel')
  return { ...server, now }
}
/** Confirms the launch dialog, once it has read what would run here. */
const launch = async (): Promise<void> => {
  const confirm = within(await screen.findByTestId('spec-launch-dialog')).getByTestId('spec-launch-confirm')
  await waitFor(() => expect(confirm).toBeEnabled())
  fireEvent.click(confirm)
}

describe('a saved Spec in the panel', () => {
  it('is built live in the conversation that defined it, which opens when the panel is not already in it', async () => {
    const { calls } = await panel(standingOf(specRecord()))
    expect(screen.queryByTestId('spec-usage')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-build-live'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ method: 'POST', path: '/tickets/7/build/start', body: { mode: 'live', conversationId: 'conv-1' } })
    await waitFor(() => expect(opened).toEqual(['conv-1']))
    expect(createAgentConversation).not.toHaveBeenCalled()
  })

  // Its checkout takes seconds to be ready: until then nothing asks again for what they have just asked for.
  it('says that it is being started, with what they pressed at work and nothing else to press', async () => {
    const saved = specRecord(), started = standingOf(saved)
    const { calls } = await panel({ ...started, summary: { ...started.summary, starting: 'live' } })
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Starting')
    expect(screen.getByTestId('spec-panel-state')).toHaveAttribute('data-run-state', 'working')
    const live = screen.getByTestId('spec-build-live')
    expect(live).toBeDisabled()
    expect(live.querySelector('.animate-spin')).not.toBeNull()
    expect(screen.queryByTestId('spec-build-alone')).not.toBeInTheDocument()
    expect(screen.getByTestId('spec-panel-build')).toHaveTextContent(/^Build it now$/)
    fireEvent.click(live)
    expect(calls).toEqual([])
  })

  it('says at once that it stopped, and nothing of how it went before, while the rest is read again', async () => {
    const building = specRecord({ state: 'building', mode: 'alone' }), { now } = await panel(standingOf(building, { standing: 'working', usage: { workedMs: 60_000, spentUsd: null, turns: 1, turnLive: true, held: 'no', step: { at: 1, of: 3, text: 'Write the test' } } }))
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Working alone')
    act(() => specStandingStore.moved('p1', 7, 'stopped'))
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent(/^Stopped$/)
    for (const gone of ['spec-panel-progress', 'spec-panel-mode-switch']) expect(screen.queryByTestId(gone)).not.toBeInTheDocument()
    now.current = standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'person', reason: 'Not now.', at: '2026-12-18T10:00:00.000Z' } }), { standing: 'stopped' })
    await act(() => specStandingStore.refresh('p1', 7))
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent(/^Stopped$/)
    expect(specStandingStore.read('p1', 7).standing).not.toHaveProperty('now')
  })

  it('says that what comes after it is still being written, also once it is saved', async () => {
    const saved = standingOf(specRecord())
    await panel({ ...saved, summary: { ...saved.summary, rest: { state: 'writing' } } })
    expect(screen.getByTestId('spec-rest')).toHaveTextContent('The next steps are being written.')
  })

  it('and on a rail too', async () => {
    const started = standingOf(specRecord())
    await panel({ ...started, summary: { ...started.summary, starting: 'alone' } })
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Starting')
    expect(screen.getByTestId('spec-build-alone')).toBeDisabled()
    expect(screen.queryByTestId('spec-build-live')).not.toBeInTheDocument()
  })

  it('gets a conversation of its own, with its name, when it never had one', async () => {
    createAgentConversation.mockResolvedValue({ id: 'conv-new' })
    const { calls } = await panel(standingOf(specRecord({ conversationId: undefined })))
    fireEvent.click(screen.getByTestId('spec-build-live'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(createAgentConversation).toHaveBeenCalledWith({ pinnedProjectId: 'p1', title: specRecord().title })
    expect(calls[0]!.body).toEqual({ mode: 'live', conversationId: 'conv-new' })
    await waitFor(() => expect(opened).toEqual(['conv-new']))
  })

  // A mission that was archived or that another computer has cannot build it: the server gives it a new one, and says which.
  it.each([
    ['built live', specRecord(), 'spec-build-live', false],
    ['launched on a rail', specRecord(), 'spec-build-alone', true],
    ['gone on with after a stop', specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'missionArchived', reason: 'Its mission was archived, so nobody goes on building it.', at: '' } }), 'spec-stopped-resume', false],
  ])('opens the conversation that the server says builds it when it is %s, and not the one it asked for', async (_how, record, button, dialog) => {
    const { calls } = await panel(standingOf(record), (call, now) => {
      if (call.path !== '/tickets/7/build/start') return undefined
      now.current = standingOf({ ...record, state: 'building', stop: undefined, conversationId: 'conv-2' })
      return { body: { record: now.current.record, summary: now.current.summary, created: false } }
    })
    fireEvent.click(screen.getByTestId(button))
    if (dialog) await launch()
    await waitFor(() => expect(opened).toEqual(['conv-2']))
    expect(calls.at(-1)!.body).toMatchObject({ conversationId: 'conv-1' })
  })

  it('reads in the order of its card: what it does, what will be true, what was decided, and then why and how far', async () => {
    await panel(standingOf(specRecord({
      seeing: 'Open Customers, press Export and open the file.', careful: ['they asked to be forgotten.'], outOfScope: ['The orders.'],
      criteria: [{ id: 'C1', text: 'There is an Export button.', kind: 'checkable', accepted: true, proposedBy: 'agent', shown: 'Open Customers: it is beside the search.' }],
      decisions: [{ id: 'D1', text: 'It goes in the bar.', reason: '', at: '', by: 'agent' }],
    })))
    const parts = ['spec-outcome', 'spec-criteria', 'spec-decisions', 'spec-text'].map((id) => screen.getByTestId(id))
    expect([...parts].sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)).toEqual(parts)
    expect(parts[0]).toHaveTextContent('How you will see it: Open Customers, press Export and open the file.')
    expect(within(parts[1]!).getByTestId('spec-criterion')).toHaveTextContent('How it is shown: Open Customers: it is beside the search.')
    expect(within(parts[3]!).getAllByRole('term').map((item) => item.textContent)).toEqual(['What to be careful with', 'Problem', 'Constraints', 'Out of scope'])
  })

  it('keeps what they answered, what went as recommended, what was left to the agent and what they turned over', async () => {
    const decision = { reason: 'Orders has its own there.', at: '', by: 'agent' as const, defining: true as const }
    await panel(standingOf(specRecord({
      openQuestions: [{ question: 'Who can export?', answer: 'Only the owner', settledBy: 'person', said: { text: 'only me, please', at: '' } }, { question: 'What separates the columns?', answer: 'Semicolon', settledBy: 'recommended' }, { question: 'Where does the code go?', delegated: true }],
      decisions: [{ id: 'D1', text: 'The button goes beside the search.', ...decision }, { id: 'D2', text: 'It goes in the menu.', ...decision, by: 'person', turned: { text: 'It goes in the header.', reason: '', at: '' } }],
    })))
    expect(screen.getAllByTestId('spec-answer').map((item) => item.textContent)).toEqual(['Who can export? Only the ownerYou answered · You said: “only me, please”', 'What separates the columns? SemicolonThe recommended answer', 'Where does the code go? Left to the agent'])
    expect(screen.getAllByTestId('spec-decision').map((item) => item.textContent)).toEqual(['D1The button goes beside the search.Orders has its own there. · the agent', 'D2It goes in the menu.It was: It goes in the header.'])
  })

  it('shows what took the place of what, what was only replaced, and what is still empty for the person to give', async () => {
    const decision = { at: '', by: 'agent' as const }
    await panel(standingOf(specRecord({
      decisions: [
        { id: 'D1', text: 'A return is offered for thirty days.', reason: 'The other pages say so.', ...decision, replacedBy: 'D2' },
        { id: 'D2', text: 'A return is offered for fourteen days.', reason: 'You asked for it.', ...decision, by: 'person', replaces: ['D1'], said: { text: 'make it fourteen', at: '' } },
        { id: 'D3', text: 'The address of the shop is empty in config/shop.json.', reason: 'Nobody gave it.', ...decision, beforePublishing: true },
        { id: 'D4', text: 'The phone of the shop is empty in config/shop.json.', reason: 'Nobody gave it.', ...decision, beforePublishing: true, filledIn: { at: '' } },
      ],
      amendments: [{ id: 'A1', change: 'retired', criterionId: 'C2', before: 'It looks tidy.', reason: 'They will look at it later.', at: '', decidedAt: '', by: 'person', state: 'applied', replaces: ['D9'] }],
    })))
    const [thirty, fourteen, address, phone] = screen.getAllByTestId('spec-decision')
    expect(thirty).toHaveAttribute('data-state', 'replaced')
    // It says nothing any more but what took its place: two decisions never seem to hold at once.
    expect(thirty!.textContent).toBe('D1A return is offered for thirty days.replaced by D2')
    expect(fourteen!.textContent).toBe('D2A return is offered for fourteen days.You asked for it. · you · instead of D1 · You said: “make it fourteen”')
    expect(address!.textContent).toBe('D3The address of the shop is empty in config/shop.json.Nobody gave it. · the agent · still empty: you fill it in')
    expect(phone!.textContent).toMatch(/ · filled in$/)
    expect(screen.getByTestId('spec-amendment')).toHaveTextContent('They will look at it later. · you · instead of D9')
  })

  it('has what was found in the project, and how each mark was settled, one word each', async () => {
    await panel(standingOf(specRecord({ found: { at: '', places: [{ path: 'src/customers/List.tsx', why: 'the list' }] }, marks: [{ id: 'M1', about: 'question', text: 'Which separator?', state: 'resolved', settled: { by: 'agent', text: 'A semicolon.', at: '' }, at: '' }, { id: 'M2', about: 'coverage', text: 'Nothing says who can export.', state: 'resolved', settled: { by: 'builder', text: '', at: '' }, at: '' }] })))
    expect(screen.queryByText('src/customers/List.tsx')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'What was found in the project' }))
    expect(screen.getByText('src/customers/List.tsx')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Auto Check: 2 things settled' }))
    expect(screen.getAllByTestId('spec-mark').map((item) => item.textContent)).toEqual(['Which separator?A semicolon.', 'Nothing says who can export.The agent decides it as it builds, and says why'])
  })

  it('lists what Auto Check settled without the person', async () => {
    await panel(standingOf(specRecord({ autoCheck: { state: 'saved', pass: 2, maxPasses: 2, startedAt: '', endedAt: '', changes: [{ kind: 'reworded', pass: 1, criterionId: 'C1', text: 'Within 2 s.', before: 'Fast.' }, { kind: 'delegated', pass: 1, text: 'Which files?' }] } })))
    const report = screen.getByTestId('spec-auto-check-report')
    expect(report).toHaveTextContent('Auto Check · 2 passes')
    expect(report).toHaveTextContent('1 criterion reworded · 1 question left to the agent')
    expect(within(report).getByText('Fast.').tagName).toBe('DEL')
  })

  it('is launched on a rail with the rules the person sets, and only what they changed is written', async () => {
    const { calls } = await panel(standingOf(specRecord()), (call) => call.method === 'GET' && call.path === '/spec-rules' ? { body: { rules: standingOf(specRecord()).rules, changed: [], defaults: {} } } : undefined, 'conv-1')
    fireEvent.click(screen.getByTestId('spec-build-alone'))
    const dialog = await screen.findByTestId('spec-launch-dialog')
    const minutes = within(dialog).getByTestId('spec-rule-minutes')
    fireEvent.change(minutes, { target: { value: '' } })
    expect(within(dialog).getByTestId('spec-launch-confirm')).toBeDisabled()
    fireEvent.change(minutes, { target: { value: '30' } })
    await launch()
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls).toEqual([
      { method: 'PUT', path: '/tickets/7/record/rules/budget', body: { value: { minutes: 30, spendUsd: null } } },
      { method: 'POST', path: '/tickets/7/build/start', body: { mode: 'alone', conversationId: 'conv-1' } },
    ])
    // The panel is already in that conversation: nothing to open.
    expect(opened).toEqual([])
  })

  it('joins a chain while nobody has worked on it, says its place in it, and can be taken out again', async () => {
    const lone = await panel(standingOf(specRecord({ state: 'saved' })))
    expect(screen.queryByTestId('spec-chain-chip')).toBeNull()
    fireEvent.click(screen.getByTestId('spec-panel-more'))
    fireEvent.click(await screen.findByTestId('spec-action-chain'))
    fireEvent.change(await screen.findByTestId('chain-add-name'), { target: { value: 'Milestone 1' } })
    fireEvent.click(screen.getByTestId('chain-add-confirm'))
    await waitFor(() => expect(lone.calls.at(-1)).toMatchObject({ method: 'POST', path: '/spec-chains', body: { name: 'Milestone 1', specs: [7] } }))
  })

  it('shows its place in its chain, and leaves it through the same menu', async () => {
    const chain = { id: 'K1', name: 'Milestone 1', state: 'draft', standing: 'ready', total: 2, done: 0, createdAt: '', updatedAt: '', members: [{ id: 5, title: 'First', state: 'saved', criteria: { total: 1, proven: 0 }, finished: false }, { id: 7, title: 'Export', state: 'saved', criteria: { total: 2, proven: 0 }, finished: false }] }
    const { calls } = await panel(standingOf(specRecord({ state: 'saved' })), (call) => call.method === 'GET' && call.path === '/spec-chains' ? { body: { chains: [chain] } } : undefined)
    const chip = await screen.findByTestId('spec-chain-chip')
    expect(chip).toHaveTextContent('Milestone 1')
    expect(chip).toHaveTextContent('2/2')
    fireEvent.click(screen.getByTestId('spec-panel-more'))
    expect(screen.queryByTestId('spec-action-chain')).toBeNull()
    fireEvent.click(await screen.findByTestId('spec-action-unchain'))
    await waitFor(() => expect(calls.at(-1)).toEqual({ method: 'PUT', path: '/spec-chains/K1', body: { specs: [5] } }))
  })

  it('offers neither once work on it has begun: its work is part of the chain\'s branch', async () => {
    await panel(standingOf(specRecord({ state: 'building', mode: 'alone' })))
    fireEvent.click(screen.getByTestId('spec-panel-more'))
    await screen.findByTestId('spec-action-rules')
    expect(screen.queryByTestId('spec-action-chain')).toBeNull()
    expect(screen.queryByTestId('spec-action-unchain')).toBeNull()
  })

  it('can make the rules the project’s own, for every Spec that starts from then on', async () => {
    const withOwnLimit = specRecord({ rules: { budget: { minutes: 60, spendUsd: null } } })
    const { calls } = await panel(standingOf(withOwnLimit), (call) => call.method === 'GET' && call.path === '/spec-rules' ? { body: { rules: standingOf(specRecord()).rules, changed: [], defaults: {} } } : undefined, 'conv-1')
    fireEvent.click(screen.getByTestId('spec-panel-more'))
    fireEvent.click(await screen.findByTestId('spec-action-rules'))
    const dialog = await screen.findByTestId('spec-launch-dialog')
    expect(dialog).toHaveTextContent('The rules of this Spec')
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-for-project')).not.toBeDisabled())
    fireEvent.change(within(dialog).getByTestId('spec-rule-minutes'), { target: { value: '90' } })
    fireEvent.click(within(dialog).getByTestId('spec-launch-for-project'))
    await launch()
    await waitFor(() => expect(calls).toHaveLength(2))
    // The project gets the rule; this Spec stops carrying its own and follows the project's.
    expect(calls).toEqual([
      { method: 'PUT', path: '/spec-rules/budget', body: { value: { minutes: 90, spendUsd: null } } },
      { method: 'PUT', path: '/tickets/7/record/rules/budget', body: {} },
    ])
  })

  it('changes a criterion only through an amendment that says why', async () => {
    const { calls } = await panel(standingOf(specRecord()))
    fireEvent.click(screen.getByLabelText('Change C1'))
    const form = screen.getByTestId('spec-amend-form')
    expect(within(form).getByTestId('spec-amend-submit')).toBeDisabled()
    fireEvent.change(within(form).getByTestId('spec-amend-text'), { target: { value: 'There is an Export button in the toolbar.' } })
    fireEvent.change(within(form).getByTestId('spec-amend-reason'), { target: { value: 'It has to say where.' } })
    fireEvent.click(within(form).getByTestId('spec-amend-submit'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ method: 'POST', path: '/tickets/7/record/amendments', body: { change: 'changed', criterionId: 'C1', text: 'There is an Export button in the toolbar.', kind: 'checkable', reason: 'It has to say where.' } })
  })
})

describe('a Spec that is being built, in the panel', () => {
  const building = (over: Partial<SpecRecord> = {}, standing: Partial<SpecStanding> = {}): SpecStanding => standingOf(specRecord({ state: 'building', mode: 'live', ...over }), { workspace: { repositories: [{ id: 'app', name: 'App', path: '/wt', branch: 'spec/7-export' }] }, candidateHash: 'h1', ...standing })

  it('says how every criterion stands, what is left, and what the last verification found, the change’s failures apart from the rest', async () => {
    await panel(building({ proofs: [{ criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'npm', args: ['test', '--', 'export'] }, registeredAt: '', passedOn: 'h0' }] }, {
      gaps: [{ kind: 'verification', text: '' }, { kind: 'review', text: '' }], usage: { workedMs: 12 * 60_000, spentUsd: 0.42, turns: 3, turnLive: false, held: 'no' },
      lastVerification: { status: 'failed', deliverable: false, at: new Date().toISOString(), candidateHash: 'h1', checks: [
        { kind: 'proof', criterion: 'C1', command: 'npm test -- export', repository: 'app', class: 'passed' }, { kind: 'check', command: 'npm run lint', repository: 'app', class: 'new', detail: 'exit 1', output: 'src/export.ts: unused' }, { kind: 'check', command: 'npm run e2e', repository: 'app', class: 'preexisting' }] },
    }))
    const criteria = screen.getAllByTestId('spec-criterion')
    expect(criteria.map((item) => item.getAttribute('data-standing'))).toEqual(['proven', 'judgement'])
    expect(criteria[0]).toHaveTextContent('npm test -- export')
    expect(within(screen.getByTestId('spec-gaps')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['The current content has not been verified.', 'It has not been reviewed yet.'])
    expect(screen.getByTestId('spec-verification-line')).toHaveAttribute('data-deliverable', 'false')
    expect(screen.getByTestId('spec-verification-new')).toHaveTextContent('1 failure of this change')
    expect(screen.getByTestId('spec-verification-new')).toHaveTextContent('src/export.ts: unused')
    expect(screen.getByTestId('spec-verification-preexisting')).toHaveTextContent('1 was already failing before')
    expect(screen.getByTestId('spec-usage')).toHaveTextContent('12m 0s of 4h')
    expect(screen.getByTestId('spec-panel-mode')).toHaveTextContent('With you')
    expect(screen.queryByTestId('spec-person-tasks')).not.toBeInTheDocument()
  })

  it('waits for the person’s word once everything passes, and delivers when they give it', async () => {
    let asked = 0
    const { calls } = await panel(building(), (call, state) => {
      if (!call.path.endsWith('/build/deliver')) return undefined
      asked += 1
      if (asked === 1) return { status: 202, body: { running: true, elapsedMs: 45_000 } }
      state.current = standingOf(specRecord({ state: 'delivered', mode: 'live', delivery: { deliveredAt: '', commits: ['c'], prUrl: 'https://example.test/pr/1' } }))
      return { body: { delivered: true, pullRequests: [{ repositoryId: 'app', branch: 'spec/7-export', prUrl: 'https://example.test/pr/1' }] } }
    })
    expect(screen.getByTestId('spec-task-deliver')).toHaveTextContent('Everything passes. Deliver it?')
    // They may be reading further down when it comes.
    expect(screen.getByTestId('spec-person-tasks').parentElement).toHaveAttribute('data-sticky', 'true')
    fireEvent.click(screen.getByTestId('spec-deliver'))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Delivered.'))
    expect(calls.map((call) => [call.path, call.body])).toEqual([['/tickets/7/build/deliver', { byPerson: true }], ['/tickets/7/build/deliver', { byPerson: true }]])
    await waitFor(() => expect(screen.getByTestId('spec-panel-pr')).toBeInTheDocument())
    expect(screen.queryByTestId('spec-person-tasks')).not.toBeInTheDocument()
  })

  it('gives the way to see it beside the question of delivering it, from this computer or else from its network', async () => {
    const { now } = await panel(building({}, { seeAt: { local: ['http://localhost:4180/', 'http://localhost:4181/admin'], network: ['http://192.168.1.20:4180/'] } }))
    const task = screen.getByTestId('spec-task-deliver')
    expect(within(task).getByTestId('spec-see-at')).toHaveTextContent('You can see it at')
    expect(within(within(task).getByTestId('spec-see-at')).getAllByRole('button').map((link) => link.textContent)).toEqual(['http://localhost:4180/', 'http://localhost:4181/admin'])
    fireEvent.click(within(task).getByRole('button', { name: 'http://localhost:4181/admin' }))
    expect(openExternalUrl).toHaveBeenCalledWith('http://localhost:4181/admin')
    now.current = building({}, { seeAt: { local: [], network: ['http://192.168.1.20:4180/'] } })
    await act(() => specStandingStore.refresh('p1', 7))
    expect(within(screen.getByTestId('spec-see-at')).getAllByRole('button').map((link) => link.textContent)).toEqual(['http://192.168.1.20:4180/'])
    now.current = building()
    await act(() => specStandingStore.refresh('p1', 7))
    expect(screen.getByTestId('spec-task-deliver')).toBeInTheDocument()
    expect(screen.queryByTestId('spec-see-at')).not.toBeInTheDocument()
  })

  it('lets the person answer an amendment the agent asked for', async () => {
    const pending = { id: 'A1', change: 'changed' as const, criterionId: 'C1', before: 'There is an Export button.', after: 'There is an Export menu.', shown: 'Open Customers and press the menu.', reason: 'The toolbar has no room.', at: '', by: 'agent' as const, state: 'pending' as const }
    const { calls } = await panel(building({ amendments: [pending] }, { gaps: [{ kind: 'amendment', text: '', refs: ['A1'] }] }))
    const task = screen.getByTestId('spec-task-amendment')
    expect(task).toHaveTextContent('The agent asks to change C1')
    expect(task).toHaveTextContent('How it is shown: Open Customers and press the menu.')
    expect(task).toHaveTextContent('The toolbar has no room.')
    // As long as what it asks is, it would cover the criteria that it is about.
    expect(screen.getByTestId('spec-person-tasks').parentElement).toHaveAttribute('data-sticky', 'false')
    fireEvent.click(within(task).getByTestId('spec-amendment-reject'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ method: 'POST', path: '/tickets/7/record/amendments/A1/decide', body: { accept: false } })
  })

  it('tells what they asked for since, with their words, from what the agent changed by itself', async () => {
    const at = '2026-12-20T10:00:00.000Z'
    await panel(building({
      mode: 'alone', criteria: [...specRecord().criteria, { id: 'C3', text: 'The file has a header.', kind: 'checkable', accepted: true, proposedBy: 'agent' }, { id: 'C4', text: 'Archived customers are out.', kind: 'checkable', accepted: true, proposedBy: 'person' }],
      amendments: [
        { id: 'A1', change: 'changed', criterionId: 'C1', before: 'x', after: 'There is an Export button.', reason: 'The word was wrong.', at, decidedAt: at, by: 'agent', state: 'applied' },
        { id: 'A2', change: 'added', criterionId: 'C3', after: 'The file has a header.', reason: 'Step 1 says which columns.', at, decidedAt: at, by: 'agent', state: 'applied' },
        { id: 'A3', change: 'added', criterionId: 'C4', after: 'Archived customers are out.', reason: 'The person asked for it.', at, decidedAt: at, by: 'person', state: 'applied', said: { text: 'leave out the archived ones', at } },
      ],
    }))
    expect(screen.getAllByTestId('spec-criterion').map((item) => within(item).queryByTestId('spec-criterion-since')?.textContent ?? null)).toEqual(['The agent reworded it after you agreed', null, 'The agent added it after you agreed', null])
    expect(screen.getAllByTestId('spec-amendment')[2]).toHaveTextContent('Added C4: Archived customers are out.The person asked for it. · you · You said: “leave out the archived ones”')
  })

  it('does not offer again what they have just pressed while the Spec is read again', async () => {
    await panel(building(), (call, state) => {
      if (!call.path.endsWith('/build/deliver')) return undefined
      state.current = standingOf(specRecord({ state: 'delivered', mode: 'live' }))
      return { body: { delivered: true } }
    })
    let isRead = (): void => undefined
    const server = fetch, held = new Promise<void>((resolve) => { isRead = resolve })
    vi.stubGlobal('fetch', async (...asked: Parameters<typeof fetch>) => { if (String(asked[0]).endsWith('/build/state')) await held; return server(...asked) })
    fireEvent.click(screen.getByTestId('spec-deliver'))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Delivered.'))
    expect(screen.getByTestId('spec-deliver')).toBeDisabled()
    isRead()
    await waitFor(() => expect(screen.queryByTestId('spec-person-tasks')).not.toBeInTheDocument())
  })

  it('delivers again, to the same pull request, what was put right after a live delivery', async () => {
    const round = (kind: 'full' | 'check', at: string) => ({ round: 1, kind, at, candidateHash: 'h1', approved: false, summary: 's' })
    const delivered = (over: Partial<SpecRecord> = {}, undelivered = true) => standingOf(specRecord({ state: 'delivered', mode: 'live',
      delivery: { deliveredAt: '2026-12-20T18:52:00.000Z', commits: ['c'], candidateHash: 'h1', prUrl: 'https://example.test/pr/39', withOpenFindings: true },
      reviews: [round('full', '2026-12-20T17:11:00.000Z'), round('check', '2026-12-20T17:15:00.000Z'), round('check', '2026-12-20T17:17:00.000Z')],
      findings: [{ id: 'R11', blocking: true, about: 'defect', text: 'A late answer reuses its id.', state: 'open', openedIn: 3 }], ...over }),
      { gaps: [{ kind: 'findings', text: '', refs: ['R11'] }], ...(undelivered ? { undelivered: true } : {}) })
    // Nothing changed since it went out: nothing to deliver.
    await panel(delivered({}, false))
    expect(screen.queryByTestId('spec-person-tasks')).not.toBeInTheDocument()
    specStandingStore.reset()
    // The agent put R11 right since: the delivery opened one more check, so it is delivered again, not "with findings".
    const { calls } = await panel(delivered(), (call) => call.path.endsWith('/build/deliver') ? { body: { delivered: true } } : undefined)
    expect(screen.getAllByTestId('spec-task-redeliver').at(-1)).toHaveTextContent('There is work since the delivery that is not part of it yet.')
    fireEvent.click(screen.getAllByTestId('spec-redeliver').at(-1)!)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/tickets/7/build/deliver', body: { byPerson: true } })
  })

  it('gives the strip the delivery of what is not out yet, and not the merge of what is, whichever came first', async () => {
    const declared = new Map<symbol, RunPrimaryAction>(), chosen = () => bestRunPrimary(declared.values())?.id
    let undelivered = false
    const delivered = () => standingOf(specRecord({ state: 'delivered', mode: 'live', delivery: { deliveredAt: '2026-12-20T18:52:00.000Z', commits: ['c'], candidateHash: 'h1', prUrl: 'https://example.test/pr/39' } }), { gaps: [], ...(undelivered ? { undelivered: true } : {}) })
    fakeServer(delivered, (call) => call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'ready', pullRequests: [{ url: 'https://example.test/pr/39', number: 39, state: 'ready' }] } } } : undefined)
    render(<RunPrimaryScope registry={{ set: (owner, action) => { declared.set(owner, action) }, remove: (owner) => { declared.delete(owner) } }}><SpecPanel projectId="p1" specId={7} conversationId={null} /></RunPrimaryScope>)
    await screen.findByTestId('spec-merge')
    await waitFor(() => expect(chosen()).toBe('merge'))
    undelivered = true
    await act(() => specStandingStore.refresh('p1', 7))
    expect(screen.getByTestId('spec-redeliver')).toBeInTheDocument()
    expect(screen.getByTestId('spec-merge')).toBeInTheDocument()
    expect(chosen()).toBe('redeliver')
    undelivered = false
    await act(() => specStandingStore.refresh('p1', 7))
    expect(chosen()).toBe('merge')
  })

  it('asks before it goes out with findings that still block', async () => {
    const round = (kind: 'full' | 'check') => ({ round: 1, kind, at: '', candidateHash: 'h1', approved: false, summary: 'Two cases break.' })
    const { calls } = await panel(building({ reviews: [round('full'), round('check'), round('check')], findings: [{ id: 'R1', blocking: true, about: 'defect', text: 'Arabic text loses letters.', state: 'open', openedIn: 1 }] }, { gaps: [{ kind: 'findings', text: '', refs: ['R1'] }] }),
      (call) => call.path.endsWith('/build/deliver') ? { body: { delivered: false, step: 'review', reason: 'The pull request could not be opened.' } } : undefined)
    expect(screen.getByTestId('spec-task-findings')).toHaveTextContent('The reviews ran out and R1 still blocks.')
    expect(screen.getByTestId('spec-finding')).toHaveAttribute('data-blocking', 'true')
    fireEvent.click(screen.getByTestId('spec-deliver-with-findings'))
    expect(calls).toHaveLength(0)
    fireEvent.click(await screen.findByRole('button', { name: 'Deliver with the findings in sight', hidden: false }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]!.body).toEqual({ byPerson: true, acceptOpenFindings: true })
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('It was not delivered', expect.objectContaining({ detail: 'The pull request could not be opened.' })))
  })

  it('says of each finding what somebody would suffer, what takes a minute, and why one was left as it is', async () => {
    const finding = { about: 'defect', state: 'open' as const, openedIn: 1 }
    await panel(building({ reviews: [{ round: 1, kind: 'full', at: '', candidateHash: 'h1', approved: false, summary: 's' }], findings: [
      { id: 'R1', blocking: true, harm: 'twice', text: 'Pressing twice makes two returns.', file: 'web/order.js', line: 7, ...finding }, { id: 'R2', blocking: true, text: 'C1 is not met.', ...finding },
      { id: 'R3', blocking: false, quick: true, text: 'The message says the old limit.', ...finding }, { id: 'R4', blocking: false, quick: true, left: 'The list is never that long.', text: 'The list does not scroll.', ...finding }, { id: 'R5', blocking: false, text: 'It was already so.', ...finding }] }))
    const about = screen.getAllByTestId('spec-finding').map((item) => item.textContent)
    expect(about).toEqual(['Pressing twice makes two returns.Blocks: something would happen twiceweb/order.js:7', 'C1 is not met.Blocks', 'The message says the old limit.Notetakes a minute to put right', 'The list does not scroll.NoteLeft as it is: The list is never that long.', 'It was already so.Note'].map((words, at) => `R${at + 1}${words}`))
  })

  it('asks for what only the person can give beside the last question, and takes their word that it is there', async () => {
    const empty = { id: 'D3', text: 'The address of the shop is empty in config/shop.json.', reason: 'Nobody gave it.', at: '', by: 'agent' as const, beforePublishing: true as const }
    const { calls } = await panel(building({ decisions: [empty] }), (call, state) => {
      if (!call.path.endsWith('/filled-in')) return undefined
      state.current = building({ decisions: [{ ...empty, filledIn: { at: '' } }] })
      return { body: { record: state.current.record } }
    })
    // It holds the delivery back in nothing.
    expect(screen.getByTestId('spec-deliver')).toBeEnabled()
    const task = screen.getByTestId('spec-task-fill-in')
    expect(task).toHaveTextContent('The address of the shop is empty in config/shop.json.Only you can give it. Tell its agent what it is, or write it in yourself, before anybody else sees this.')
    fireEvent.click(within(task).getByTestId('spec-filled-in'))
    await waitFor(() => expect(calls).toEqual([{ method: 'PUT', path: '/tickets/7/build/decisions/D3/filled-in', body: { filledIn: true } }]))
    await waitFor(() => expect(screen.queryByTestId('spec-task-fill-in')).not.toBeInTheDocument())
  })

  it('says that it is ready while it waits for their go-ahead, and not that it is being built', async () => {
    await panel(building({}, { gaps: [] }))
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Ready to deliver')
    specStandingStore.reset()
    await panel(building({}, { gaps: [{ kind: 'review', text: '' }] }))
    expect(screen.getAllByTestId('spec-panel-state').at(-1)).toHaveTextContent('Being built')
  })

  it('says that Specrails does not answer, and not what the browser says of it', async () => {
    await panel(building({}, { gaps: [] }))
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fireEvent.click(screen.getAllByTestId('spec-deliver').at(-1)!)
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That could not be done', expect.objectContaining({ detail: 'Specrails is not answering. Try again.' })))
  })

  it('says that it was the provider, and not Specrails, that could not do its part of a delivery', async () => {
    await panel(building({}, { gaps: [] }), (call) => call.path.endsWith('/build/deliver') ? { status: 502, body: { error: 'specrails_failure', detail: "The agent's turn ended as failed: usage limit", away: { of: 'claude', why: 'quota' } } } : undefined)
    fireEvent.click(screen.getAllByTestId('spec-deliver').at(-1)!)
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That could not be done', expect.objectContaining({ detail: 'Nothing you did caused it. The provider’s usage limit is used up.' })))
  })

  it('says why it was not delivered in the person’s words, not in the ones its agent reads', async () => {
    await panel(building({}, { gaps: [] }), (call) => call.path.endsWith('/build/deliver') ? { body: { delivered: false, step: 'verification', why: 'checks-fail', reason: 'The verification does not pass: something fails because of the change.' } } : undefined)
    fireEvent.click(screen.getAllByTestId('spec-deliver').at(-1)!)
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('It was not delivered', expect.objectContaining({ detail: 'Something fails because of this change. The last verification says what.' })))
  })

  it('hands a rail back to the person, and a live build to a rail', async () => {
    const { calls } = await panel(building({ mode: 'alone' }, { standing: 'working', usage: { workedMs: 1000, spentUsd: null, turns: 1, turnLive: true, held: 'no' } }), undefined, 'conv-1')
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Working alone')
    expect(screen.queryByTestId('spec-person-tasks')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-go-live'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]!.body).toEqual({ mode: 'live', conversationId: 'conv-1' })
  })

  it('says of a rail they wrote to that it goes on alone by itself, and lets them keep it or give it back now', async () => {
    const { calls } = await panel(building({}, { goesBack: true }), (call, state) => {
      if (!call.path.endsWith('/build/start')) return undefined
      state.current = building()
      return undefined
    }, 'conv-1')
    const footer = screen.getByTestId('spec-panel-mode-switch')
    expect(footer).toHaveTextContent('If nobody writes for half an hour, the agent goes on alone.')
    fireEvent.click(screen.getByTestId('spec-go-alone'))
    expect(await screen.findByTestId('spec-launch-dialog')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByTestId('spec-launch-dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('spec-launch-dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByTestId('spec-go-live'))
    await waitFor(() => expect(calls.map(({ body }) => body)).toEqual([{ mode: 'live', conversationId: 'conv-1' }]))
    // It is theirs now, and only then.
    await waitFor(() => expect(footer).toHaveTextContent('The agent asks you before it amends a criterion'))
    expect(screen.queryByTestId('spec-go-live')).not.toBeInTheDocument()
  })
})

describe('a saved Spec of a chain, in the panel', () => {
  const member = (id: number, state: string, finished = false) => ({ id, title: `Spec ${id}`, state, criteria: { total: 1, proven: 0 }, finished })
  const chain = (state: string, members: Array<ReturnType<typeof member>>) => ({ id: 'K3', name: 'Shop website', state, standing: state === 'running' ? 'working' : 'ready', current: members.find(({ finished }) => !finished)?.id, total: members.length, done: 0, createdAt: '', updatedAt: '', members })
  const withChains = (chains: unknown[]) => (call: Call) => call.path.endsWith('/spec-chains') ? { body: { chains } } : undefined

  it('offers to build the first one of a chain not launched, saying that the chain then gets going', async () => {
    await panel(standingOf(specRecord({ state: 'saved' })), withChains([chain('draft', [member(7, 'saved'), member(8, 'saved')])]))
    await waitFor(() => expect(screen.getByTestId('spec-panel-build')).toHaveTextContent('It is the first of its chain “Shop website”: building it gets the chain going'))
    expect(screen.getByTestId('spec-build-alone')).toBeInTheDocument()
  })

  it('offers no start to a later one: it says which it comes after, or that the running chain starts it', async () => {
    const { calls } = await panel(standingOf(specRecord({ state: 'saved' })), withChains([chain('draft', [member(6, 'saved'), member(7, 'saved')])]))
    expect(await screen.findByTestId('spec-panel-chain-order')).toHaveTextContent('It comes after #6 in its chain “Shop website”: its Specs are built in order.')
    expect(screen.queryByTestId('spec-build-alone')).not.toBeInTheDocument()
    expect(screen.queryByTestId('spec-build-live')).not.toBeInTheDocument()
    expect(calls).toEqual([])
  })

  it('leaves a saved Spec of a running chain to the chain', async () => {
    await panel(standingOf(specRecord({ state: 'saved' })), withChains([chain('running', [member(6, 'building'), member(7, 'saved')])]))
    expect(await screen.findByTestId('spec-panel-chain-order')).toHaveTextContent('The chain “Shop website” starts it when its turn comes.')
    expect(screen.queryByTestId('spec-build-alone')).not.toBeInTheDocument()
  })
})

describe('the night of a Spec built alone, in the panel', () => {
  it('says what it waited for, what git said, and the hours in which nothing could work', async () => {
    const at = '2026-12-25T07:00:00.000Z'
    await panel(standingOf(specRecord({ state: 'building', mode: 'alone' }), { standing: 'paused-signin', supervisor: { log: [
      { at, code: 'slept', detail: '2026-12-25T01:00:00.000Z/2026-12-25T06:00:00.000Z' }, { at, code: 'waiting-provider', detail: 'Overloaded' }, { at, code: 'resumed' }, { at, code: 'waiting-delivery', detail: 'could not read Username' },
    ] } }))
    expect(screen.getByText('Paused: sign-in needed')).toBeInTheDocument()
    const log = screen.getByTestId('spec-supervisor')
    expect(log).toHaveTextContent(/This computer slept from Dec 2\d, \d\d:00 to Dec 2\d, \d\d:00\./)
    for (const line of ["Waiting for the provider’s service to work again.", 'The wait is over: the agent is working again.', 'Its work is finished, but it could not be delivered: could not read Username']) expect(log).toHaveTextContent(line)
    // What was said goes under the wait, once.
    expect(screen.getAllByTestId('spec-supervisor-said').map((said) => said.textContent)).toEqual(['Overloaded'])
  })

  it('says when it is tried again and what was said, and has it tried now', async () => {
    const wait = { since: new Date(Date.now() - 60_000).toISOString(), next: new Date(Date.now() + 240_000).toISOString(), said: 'Overloaded' }
    const { calls } = await panel(standingOf(specRecord({ state: 'building', mode: 'alone' }), { standing: 'paused-provider', wait }))
    expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent(`Next try at ${shortTime(wait.next)}`)
    expect(screen.getByTestId('spec-panel-wait-said')).toHaveTextContent('Overloaded')
    fireEvent.click(screen.getByTestId('spec-rail-retry'))
    await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/tickets/7/build/retry', body: {} }]))
    expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent('Retrying…')
    expect(screen.getByTestId('spec-panel-wait-said')).toHaveTextContent('Overloaded')
  })
})

describe('a Spec that stopped or was delivered, in the panel', () => {
  it.each([
    ['passed', {}, 'Delivered and its checks pass: the rail is over.'],
    ['there were none', { checks: 'none' }, 'Delivered, and there are no checks to wait for: the rail is over.'],
  ])('says of its checks, once the rail is over, what became of them: %s', async (_name, over, words) => {
    await panel(standingOf(specRecord({ state: 'delivered', mode: 'alone', delivery: { deliveredAt: '', commits: ['c'] } }), { supervisor: { log: [{ at: new Date().toISOString(), code: 'finished', ...over }] } }))
    expect(screen.getByTestId('spec-supervisor')).toHaveTextContent(words)
  })

  it('names the rule that stopped it and offers to take it up, relaunch it or discard it', async () => {
    const stopped = standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'budget', reason: 'The 240 minutes of work set for this Spec are used up.', at: '' } }), { supervisor: { log: [{ at: new Date().toISOString(), code: 'stopped', detail: 'budget: …' }] } })
    const { calls } = await panel(stopped, undefined, 'conv-1')
    const task = screen.getByTestId('spec-task-stopped')
    expect(task).toHaveTextContent('Stopped by: Limit')
    expect(task).toHaveTextContent('The time or the spend set for this Spec is used up.')
    expect(screen.getByTestId('spec-supervisor')).toHaveTextContent('It stopped the work.')
    fireEvent.click(within(task).getByTestId('spec-stopped-relaunch'))
    expect(await screen.findByTestId('spec-launch-dialog')).toHaveTextContent('Relaunch with more margin')
    fireEvent.keyDown(screen.getByTestId('spec-launch-dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('spec-launch-dialog')).not.toBeInTheDocument())
    fireEvent.click(within(screen.getByTestId('spec-task-stopped')).getByTestId('spec-stopped-discard'))
    const confirm = await screen.findByTestId('spec-discard-confirm')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ method: 'POST', path: '/tickets/7/record/discard', body: {} })
  })

  it('launches it again as it was when the only thing missing was an agent that could work', async () => {
    await panel(standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'noProgress', code: 'signin', reason: 'Its agent has no session.', at: '' } })))
    const task = screen.getByTestId('spec-task-stopped')
    // What its reason says to do is the button in front, and it speaks of no margin.
    expect(within(task).getAllByRole('button').map((button) => button.textContent)).toEqual(['Discard', 'Take it up live', 'Relaunch…'])
    fireEvent.click(within(task).getByTestId('spec-stopped-relaunch'))
    expect(await screen.findByTestId('spec-launch-dialog')).not.toHaveTextContent('margin')
    expect(screen.getByTestId('spec-launch-confirm')).toHaveTextContent('Launch')
  })

  it('shows the words the agent wrote when it stopped for something only a person has', async () => {
    await panel(standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'personOnly', reason: 'Necesito la clave de la API de pagos.', at: '' } })))
    expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent('Stopped by: What only a person has')
    expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent('Necesito la clave de la API de pagos.')
  })

  it('links a delivery’s pull request and says when the work stayed on a local branch', async () => {
    await panel(standingOf(specRecord({ state: 'closed', mode: 'alone', delivery: { deliveredAt: '', commits: ['c'], withOpenFindings: true, pullRequests: [{ repositoryId: 'app', branch: 'spec/7-export', prUrl: 'https://example.test/pr/1' }, { repositoryId: 'docs', branch: 'spec/7-export', local: true }] } }), { standing: 'delivered' }))
    expect(screen.getByTestId('spec-panel-pr')).toHaveTextContent('Pull request')
    expect(screen.getByTestId('spec-delivery-notes')).toHaveTextContent('This repository has no remote: the work is committed on the branch spec/7-export.')
    expect(screen.getByTestId('spec-delivery-notes')).toHaveTextContent('Delivered with review findings that still block.')
    expect(screen.queryByTestId('spec-panel-mode-switch')).not.toBeInTheDocument()
    expect(screen.getByTestId('spec-panel-open-conversation')).toBeInTheDocument()
  })

  it('says once which repositories of a Spec have no remote, when their branches have the same name', async () => {
    const parts = [{ repositoryId: 'app', branch: 'spec/7-export', local: true as const }, { repositoryId: 'docs', branch: 'spec/7-export', local: true as const }]
    await panel(standingOf(specRecord({ state: 'closed', mode: 'alone', delivery: { deliveredAt: '', commits: ['c'], pullRequests: parts } }), {
      workspace: { repositories: [{ id: 'app', name: 'shop', path: '/w/shop', branch: 'spec/7-export' }, { id: 'docs', name: 'manual', path: '/w/manual', branch: 'spec/7-export' }] },
    }))
    const notes = within(screen.getByTestId('spec-delivery-notes')).getAllByRole('listitem')
    expect(notes.map((note) => note.textContent)).toEqual(['No remote in shop, manual: the work is committed on the branch spec/7-export.'])
  })

  it('leaves the surface it is shown in for the conversation, and only when the person asks for it', async () => {
    const onLeave = vi.fn()
    const now = standingOf(specRecord({ state: 'delivered', mode: 'alone', conversationId: 'conv-9' }))
    fakeServer(() => now)
    render(<SpecPanel projectId="p1" specId={now.record.id} onLeave={onLeave} />)
    fireEvent.click(await screen.findByTestId('spec-panel-open-conversation'))
    expect(onLeave).toHaveBeenCalledTimes(1)
    expect(opened).toEqual(['conv-9'])
  })

  describe('merging what it delivered', () => {
    const URL_ = 'https://github.com/acme/app/pull/28'
    const pr = (state: string) => ({ url: URL_, number: 28, state, draft: true, headSha: 'a'.repeat(40), base: 'main' })
    const delivered = (over: Partial<SpecRecord> = {}) => standingOf(specRecord({ state: 'delivered', mode: 'alone', delivery: { deliveredAt: '', commits: ['c'], prUrl: URL_, pullRequests: [{ repositoryId: 'app', branch: 'spec/7-export', prUrl: URL_ }] }, ...over }))

    it('says a pull request of no repository of the project is not touched from here, and offers nothing to do with it', async () => {
      await panel(delivered(), (call) => call.method === 'GET' && call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'waiting', reason: 'foreign', pullRequests: [{ ...pr('unknown'), state: 'foreign', base: null }] } } } : undefined)
      const row = await screen.findByTestId('spec-merge')
      expect(row).toHaveTextContent('#28 is not from this project')
      expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('Specrails does not read it, merge it or close it.')
      expect(within(row).queryByTestId('spec-merge-action')).not.toBeInTheDocument()
    })

    it('says why its pull request could not be opened, also of a delivery that noted no reason, and has only that done again', async () => {
      const held = (why?: string) => ({ state: 'waiting', reason: 'not-opened', pullRequests: [], unopened: [{ repositoryId: 'app', branch: 'feat/7', ...(why ? { why } : {}) }] })
      const record = delivered({ delivery: { deliveredAt: '', commits: ['c'], pullRequests: [{ repositoryId: 'app', branch: 'feat/7' }] } })
      let tries = 0
      const { calls } = await panel(record, (call) => call.path === '/tickets/7/build/merge' ? { body: { merge: held() } }
        : call.path === '/tickets/7/build/pull-request' ? { body: { merge: ++tries === 1 ? held('signed-out') : { state: 'ready', pullRequests: [pr('ready')] } } } : undefined)
      const row = await screen.findByTestId('spec-merge')
      expect(row).toHaveTextContent('The pull request of feat/7 could not be opened')
      expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('It was not noted why.')
      fireEvent.click(within(row).getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(calls.filter((call) => call.path === '/tickets/7/build/pull-request')).toHaveLength(1))
      expect(calls.some((call) => call.path.endsWith('/deliver'))).toBe(false)
    })

    it('says a pull request closed without being merged is final, and offers nothing to merge', async () => {
      await panel(delivered(), (call) => call.method === 'GET' && call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'waiting', reason: 'closed', pullRequests: [pr('closed')] } } } : undefined)
      const row = await screen.findByTestId('spec-merge')
      expect(row).toHaveTextContent('#28 was closed without being merged')
      expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('In a few minutes its Specs stop')
      expect(within(row).queryByTestId('spec-merge-action')).not.toBeInTheDocument()
    })

    it('tells a Spec stopped because its pull request was closed, in the person\'s words', async () => {
      await panel(standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'prClosed', reason: 'Its pull request was closed without being merged.', at: '' } })))
      expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent('Stopped by: Pull request closed')
      expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent('Launch it again to open a new one, or discard it.')
    })

    it.each([['missionElsewhere', 'Its mission is on another computer', 'go on with the mission here first'], ['missionArchived', 'Its mission is archived', 'restore the mission and launch the Spec again'], ['cardDeleted', 'It was deleted', 'launch it again to go on with it']] as const)('tells a Spec stopped because nobody can go on in its mission, or because it was deleted (%s), and what to do about it', async (rule, name, advice) => {
      await panel(standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule, reason: 'Its mission goes on in Tower.', at: '' } })))
      expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent(`Stopped by: ${name}`)
      expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent(advice)
    })

    it('offers nothing to merge while another computer has what it delivered, until this one goes on with it', async () => {
      let isHere = false, reads = 0
      await panel(delivered(), (call) => {
        if (call.path !== '/tickets/7/build/merge') return undefined
        reads++
        return { body: { merge: { state: 'ready', ...(isHere ? {} : { elsewhere: 'Studio' }), pullRequests: [pr('ready')] } } }
      })
      await waitFor(() => expect(reads).toBe(1))
      await act(async () => { await Promise.resolve() })
      expect(screen.queryByTestId('spec-merge')).not.toBeInTheDocument()
      isHere = true
      act(() => { specStandingStore.apply('p1', 7, standingOf({ ...delivered().record, updatedAt: '2026-12-25T10:00:00.000Z' })) })
      expect(await screen.findByTestId('spec-merge')).toHaveTextContent('#28 can be merged into main')
    })

    it('says why it cannot be merged yet, and keeps the button off', async () => {
      const { calls } = await panel(delivered(), (call) => call.method === 'GET' && call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'waiting', reason: 'checks-pending', pullRequests: [pr('checks-pending')] } } } : undefined)
      const row = await screen.findByTestId('spec-merge')
      expect(row).toHaveTextContent('#28 cannot be merged yet')
      expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('Its checks are still running.')
      expect(within(row).getByTestId('spec-merge-action')).toBeDisabled()
      expect(calls).toEqual([])
    })

    it('names what is still empty before it goes in, once, and holds nothing back for it', async () => {
      await panel(delivered(), (call) => call.method === 'GET' && call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'ready', pullRequests: [pr('ready')], toFillIn: [{ spec: 7, id: 'D3', text: 'The address of the shop is empty.' }] } } } : undefined)
      const row = await screen.findByTestId('spec-merge')
      // The panel asks for it itself, right above.
      expect(within(row).queryByTestId('spec-merge-fill-in')).not.toBeInTheDocument()
      fireEvent.click(within(row).getByTestId('spec-merge-action'))
      expect(within(await screen.findByTestId('spec-merge-confirm')).getByTestId('spec-merge-fill-in')).toHaveTextContent('Still empty, for you to fill in before it is published:The address of the shop is empty.')
    })

    it('merges it once GitHub lets it in, after the person confirms, and says so', async () => {
      const { calls } = await panel(delivered(), (call, now) => {
        if (call.path !== '/tickets/7/build/merge') return undefined
        if (call.method === 'GET') return { body: { merge: { state: 'ready', pullRequests: [pr('ready')] } } }
        now.current = standingOf(specRecord({ ...now.current.record, state: 'closed' }))
        return { body: { merged: [URL_], queued: [], closed: [7], merge: { state: 'merged', pullRequests: [pr('merged')] } } }
      })
      const row = await screen.findByTestId('spec-merge')
      expect(row).toHaveTextContent('#28 can be merged into main')
      fireEvent.click(within(row).getByTestId('spec-merge-action'))
      const confirm = await screen.findByTestId('spec-merge-confirm')
      expect(confirm).toHaveTextContent('Merge #28 into main?')
      expect(confirm).toHaveTextContent('It cannot be undone from here.')
      fireEvent.click(within(confirm).getByRole('button', { name: 'Merge' }))
      await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/tickets/7/build/merge', body: {} }]))
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('#28 merged into main.'))
    })

    it('asks its agent to resolve what it can put right, and says it is at it until the pull request moves on', async () => {
      // Desktop remembers the ask: read again, the merge says its agent is at it.
      let asked = false
      const merge = () => ({ state: 'waiting', reason: 'conflict', resolver: 7, ...(asked ? { resolving: { reason: 'conflict', spec: 7 } } : {}), pullRequests: [pr('conflict')] })
      const { calls } = await panel(delivered(), (call) => {
        if (call.path === '/tickets/7/build/merge') return { body: { merge: merge() } }
        if (call.path === '/tickets/7/build/resolve') { asked = true; return { body: { merge: merge() } } }
        return undefined
      })
      const row = await screen.findByTestId('spec-merge')
      expect(row).toHaveTextContent('It conflicts with main.')
      const button = within(row).getByTestId('spec-merge-action')
      expect(button).toHaveTextContent('Resolve conflicts')
      expect(button).toBeEnabled()
      fireEvent.click(button)
      await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/tickets/7/build/resolve', body: {} }]))
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Asked its agent: you can follow it in its mission.'))
      await waitFor(() => expect(within(screen.getByTestId('spec-merge')).getByTestId('spec-merge-action')).toHaveTextContent('Resolving conflicts…'))
      expect(within(screen.getByTestId('spec-merge')).getByTestId('spec-merge-action')).toBeDisabled()
      expect(screen.getByTestId('spec-merge-resolving')).toHaveTextContent('Its agent is at it, in its mission.')
    })

    it('names what its agent will do for failing checks and a branch behind, and offers nothing for what the repository asks', async () => {
      for (const [reason, label] of [['checks-failing', 'Fix the checks'], ['behind', 'Bring up to date']] as const) {
        cleanup()
        specStandingStore.reset()
        await panel(delivered(), (call) => call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'waiting', reason, resolver: 7, pullRequests: [pr(reason)] } } } : undefined)
        expect(within(await screen.findByTestId('spec-merge')).getByTestId('spec-merge-action')).toHaveTextContent(label)
      }
    })

    it('keeps the merge button off, with no agent to ask, for an approval the repository wants', async () => {
      await panel(delivered(), (call) => call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'waiting', reason: 'needs-review', pullRequests: [pr('needs-review')] } } } : undefined)
      const action = within(await screen.findByTestId('spec-merge')).getByTestId('spec-merge-action')
      expect(action).toHaveTextContent('Merge')
      expect(action).toBeDisabled()
    })

    it('says what GitHub answered when it refuses the merge', async () => {
      await panel(delivered(), (call) => {
        if (call.path !== '/tickets/7/build/merge') return undefined
        if (call.method === 'GET') return { body: { merge: { state: 'ready', pullRequests: [pr('ready')] } } }
        return { status: 409, body: { error: 'merge-refused', detail: `${URL_}: the base branch policy prohibits the merge`, details: ['failed'], merged: [], queued: [], closed: [] } }
      })
      fireEvent.click(within(await screen.findByTestId('spec-merge')).getByTestId('spec-merge-action'))
      fireEvent.click(within(await screen.findByTestId('spec-merge-confirm')).getByRole('button', { name: 'Merge' }))
      await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ detail: expect.stringContaining('the base branch policy prohibits the merge') })))
      expect(toastSuccess).not.toHaveBeenCalled()
    })

    describe('where there is no remote, and it stayed on a branch of this computer', () => {
      const BRANCH = 'feat/7-export', COMMAND = `git -C /work/shop merge ${BRANCH}`
      const branch = (state: string, over: Record<string, unknown> = {}) => ({ repositoryId: 'app', repository: 'shop', branch: BRANCH, base: 'main', state, headSha: 'a'.repeat(40), files: [], command: COMMAND, ...over })
      const stayed = () => delivered({ delivery: { deliveredAt: '', commits: ['c'], pullRequests: [{ repositoryId: 'app', branch: BRANCH, local: true }] } })
      const rowOf = async (view: Record<string, unknown>) => {
        await panel(stayed(), (call) => call.path === '/tickets/7/build/merge' ? { body: { merge: { pullRequests: [], ...view } } } : undefined)
        return screen.findByTestId('spec-merge')
      }

      it('names the branch and where it goes, and brings it in with one press that publishes nothing', async () => {
        const { calls } = await panel(stayed(), (call, now) => {
          if (call.path !== '/tickets/7/build/merge') return undefined
          if (call.method === 'GET') return { body: { merge: { state: 'ready', pullRequests: [], branches: [branch('ready')] } } }
          now.current = standingOf(specRecord({ ...now.current.record, state: 'closed' }))
          return { body: { merged: [BRANCH], queued: [], closed: [7], merge: { state: 'merged', pullRequests: [], branches: [branch('merged')] } } }
        })
        const row = await screen.findByTestId('spec-merge')
        expect(row).toHaveTextContent(`${BRANCH} can be merged into main`)
        expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('This repository has no remote, so it goes in here, on this computer.')
        expect(row).not.toHaveTextContent('GitHub')
        expect(within(row).queryByTestId('spec-merge-command')).not.toBeInTheDocument()
        // Said once.
        expect(screen.queryByTestId('spec-delivery-notes')).not.toBeInTheDocument()
        fireEvent.click(within(row).getByTestId('spec-merge-action'))
        const confirm = await screen.findByTestId('spec-merge-confirm')
        expect(confirm).toHaveTextContent('Nothing is published.')
        fireEvent.click(within(confirm).getByRole('button', { name: 'Merge' }))
        await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/tickets/7/build/merge', body: {} }]))
        await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(`${BRANCH} merged into main.`))
      })

      it('says which files are in conflict, asks its agent to resolve them, and has the command to do it by hand', async () => {
        const writeText = vi.fn(async () => undefined)
        vi.stubGlobal('navigator', { ...navigator, languages: navigator.languages, clipboard: { writeText } })
        const row = await rowOf({ state: 'waiting', reason: 'conflict', resolver: 7, branches: [branch('conflict', { files: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'] })] })
        expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('It conflicts with main in a.ts, b.ts, c.ts +2.')
        expect(within(row).getByTestId('spec-merge-action')).toHaveTextContent('Resolve conflicts')
        expect(within(row).getByTestId('spec-merge-command')).toHaveTextContent(COMMAND)
        fireEvent.click(within(row).getByRole('button', { name: 'Copy' }))
        await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(COMMAND))
        expect(await within(row).findByRole('button', { name: 'Copied' })).toBeInTheDocument()
        vi.unstubAllGlobals()
      })

      it.each([
        ['uncommitted', { files: ['app.ts'], command: undefined }, 'You have uncommitted changes in files it changes too: app.ts.'],
        ['busy', { command: undefined }, 'A merge or a rebase is halfway in that repository.'],
        ['undelivered', {}, 'The branch has commits made after the delivery.'],
        ['gone', { command: undefined }, 'One of the two branches is not there any more.'],
        ['unknown', {}, 'Git could not say whether it goes in without conflicts.'],
      ] as const)('waits, and says what it waits for: %s', async (state, over, words) => {
        const row = await rowOf({ state: 'waiting', reason: state, branches: [branch(state, over)] })
        expect(row).toHaveTextContent(`${BRANCH} cannot be merged yet`)
        expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent(words)
        expect(within(row).getByTestId('spec-merge-action')).toBeDisabled()
        expect(!!within(row).queryByTestId('spec-merge-command')).toBe(!('command' in over))
      })

      it('with several repositories, says in which one', async () => {
        const row = await rowOf({ state: 'waiting', reason: 'busy', branches: [branch('ready'), branch('busy', { repositoryId: 'api', repository: 'billing' })] })
        expect(row).toHaveTextContent(`${BRANCH} cannot be merged yet`)
        expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('billing: A merge or a rebase is halfway')
      })
    })

    it('says in the person’s words that what they pressed can no longer be merged, and reads why', async () => {
      let state = 'ready'
      await panel(delivered(), (call) => {
        if (call.path !== '/tickets/7/build/merge') return undefined
        if (call.method === 'GET') return { body: { merge: { state: state === 'ready' ? 'ready' : 'waiting', ...(state === 'ready' ? {} : { reason: state }), pullRequests: [pr(state)] } } }
        state = 'conflict'
        return { status: 409, body: { error: 'not-mergeable', detail: 'It cannot be merged yet: conflict.', details: ['conflict'] } }
      })
      fireEvent.click(within(await screen.findByTestId('spec-merge')).getByTestId('spec-merge-action'))
      fireEvent.click(within(await screen.findByTestId('spec-merge-confirm')).getByRole('button', { name: 'Merge' }))
      await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ detail: 'It cannot be merged as it is now. The Spec says why.' })))
      await waitFor(() => expect(screen.getByTestId('spec-merge-detail')).toHaveTextContent('It conflicts with main.'))
    })

    const chainWith = (over: Record<string, unknown>) => ({ id: 'K1', name: 'Synthwave', state: 'running', standing: 'checks', total: 2, done: 1, createdAt: '', updatedAt: '', members: [{ id: 6, title: 'x', state: 'delivered', criteria: { total: 1, proven: 1 }, finished: true }, { id: 7, title: 'y', state: 'delivered', criteria: { total: 1, proven: 1 }, finished: false }], ...over })

    it('on a Spec of a chain, says it is merged with its chain until every Spec of it finished', async () => {
      const { calls } = await panel(delivered(), (call) => call.path.endsWith('/spec-chains') ? { body: { chains: [chainWith({})] } } : undefined)
      expect(await screen.findByTestId('spec-merge-with-chain')).toHaveTextContent('It is merged with its chain “Synthwave” once every Spec of it has finished.')
      expect(screen.queryByTestId('spec-merge')).not.toBeInTheDocument()
      expect(calls).toEqual([])
    })

    it('on a Spec of a finished chain with no remote, brings in the branch that all of them share', async () => {
      const branch = { repositoryId: 'app', repository: 'shop', branch: 'feat/6-7', base: 'main', state: 'ready', headSha: 'a'.repeat(40), files: [], command: 'git merge feat/6-7' }
      await panel(delivered({ delivery: { deliveredAt: '', commits: ['c'], pullRequests: [{ repositoryId: 'app', branch: 'feat/6-7', local: true }] } }), (call) => {
        if (call.path.endsWith('/spec-chains')) return { body: { chains: [chainWith({ state: 'done', standing: 'done', done: 2 })] } }
        return call.path === '/spec-chains/K1/merge' ? { body: { merge: { state: 'ready', chain: 'K1', pullRequests: [], branches: [branch] } } } : undefined
      })
      const row = await screen.findByTestId('spec-merge')
      expect(within(row).getByTestId('spec-merge-chain')).toHaveTextContent('With its chain “Synthwave”: one branch for all its Specs.')
      expect(row).toHaveTextContent('feat/6-7 can be merged into main')
      expect(screen.queryByTestId('spec-merge-with-chain')).not.toBeInTheDocument()
    })

    it('on a Spec of a finished chain, merges the chain\'s pull request from there', async () => {
      const { calls } = await panel(delivered(), (call) => {
        if (call.path.endsWith('/spec-chains')) return { body: { chains: [chainWith({ state: 'done', standing: 'done', done: 2, prUrl: URL_ })] } }
        if (call.path === '/spec-chains/K1/merge') return call.method === 'GET' ? { body: { merge: { state: 'ready', chain: 'K1', pullRequests: [pr('ready')] } } } : { body: { merged: [URL_], queued: [], closed: [6, 7], merge: { state: 'merged', pullRequests: [pr('merged')] } } }
        return undefined
      })
      const row = await screen.findByTestId('spec-merge')
      expect(within(row).getByTestId('spec-merge-chain')).toHaveTextContent('With its chain “Synthwave”: one pull request for all its Specs.')
      expect(row).toHaveTextContent('#28 can be merged into main')
      fireEvent.click(within(row).getByTestId('spec-merge-action'))
      fireEvent.click(within(await screen.findByTestId('spec-merge-confirm')).getByRole('button', { name: 'Merge' }))
      await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/spec-chains/K1/merge', body: {} }]))
    })
  })

  it.each(['intent', 'saved', 'building', 'closed', 'discarded'] as const)('has the history of a Spec that is %s at its end, closed', async (state) => {
    await panel(standingOf(specRecord({ state })))
    const history = screen.getByTestId('spec-history')
    expect(within(history).getByRole('button', { name: 'History' })).toHaveAttribute('aria-expanded', 'false')
    const criteria = screen.queryByTestId('spec-criteria') ?? screen.getByTestId('spec-intent-criteria')
    expect(criteria.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('restores a discarded Spec', async () => {
    const { calls } = await panel(standingOf(specRecord({ state: 'discarded' })))
    fireEvent.click(screen.getByTestId('spec-restore'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]!.path).toBe('/tickets/7/record/restore')
  })
})
