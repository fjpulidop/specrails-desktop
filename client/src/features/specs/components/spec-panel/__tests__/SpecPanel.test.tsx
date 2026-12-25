import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
const createAgentConversation = vi.fn()
vi.mock('../../../../missions/lib/agent-api', () => ({ createAgentConversation: (...args: unknown[]) => createAgentConversation(...args) }))
const toastSuccess = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => toastSuccess(...args) } }))

import { OPEN_MISSION_EVENT } from '../../../../../lib/mission-events'
import { specChainsStore } from '../../../lib/spec-chains-store'
import { specStandingStore } from '../../../lib/spec-standing-store'
import type { SpecRecord, SpecStanding } from '../../../lib/spec-record'
import { SpecPanel } from '../SpecPanel'
import { fakeServer, specRecord, standingOf, type Call } from './spec-panel-fixtures'

let opened: string[]
const hearOpen = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener
beforeEach(() => {
  specStandingStore.reset(); specChainsStore.reset()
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
const intent = (over: Partial<SpecRecord> = {}): SpecRecord => specRecord({ state: 'intent', savedAt: undefined, criteria: [{ id: 'C1', text: 'The export is fast.', kind: 'checkable', accepted: false, proposedBy: 'agent' }, { id: 'C2', text: 'It looks tidy.', kind: 'judgement', accepted: true, proposedBy: 'person' }], ...over })

describe('an Intent in the panel', () => {
  it('says whether saving will first show a fresh reader all of it, what changed, or nothing', async () => {
    const settled = intent({ criteria: [{ id: 'C1', text: 'The export is fast.', kind: 'checkable', accepted: true, proposedBy: 'person' }] })
    const view = await panel(standingOf(settled, { unread: true }))
    expect(screen.getByTestId('spec-intent-ready')).toHaveTextContent('Saving it first shows it to a fresh reader, who has not seen this conversation.')
    // Before Save as Spec the reader has not read it: the check is not offered yet.
    expect(screen.queryByTestId('spec-intent-check')).not.toBeInTheDocument()
    view.now.current = standingOf({ ...settled, readerSeen: { body: 'h', criteria: {} } }, { unread: true })
    fireEvent.click(screen.getByTestId('spec-intent-save'))
    await screen.findByTestId('spec-intent-check')
    await waitFor(() => expect(screen.getByTestId('spec-intent-ready')).toHaveTextContent('Saving it first shows a fresh reader what changed since it was read.'))
    view.now.current = standingOf({ ...settled, readerSeen: { body: 'h', criteria: {} } }, { unread: false })
    fireEvent.click(screen.getByTestId('spec-intent-check'))
    await waitFor(() => expect(screen.getByTestId('spec-intent-ready')).toHaveTextContent('Nothing is missing and a fresh reader has read it.'))
  })

  it('shows what is missing and keeps Save off until nothing is', async () => {
    await panel(standingOf(intent({ openQuestions: [{ question: 'Comma or semicolon?' }] })))
    expect(screen.getByTestId('spec-panel')).toHaveAttribute('data-spec-state', 'intent')
    const gaps = within(screen.getByTestId('spec-intent-gaps')).getAllByRole('listitem').map((item) => item.textContent)
    expect(gaps).toEqual(['C1 is worded by the agent and waits for you to accept it.', '1 open question is neither answered nor left to the agent.'])
    expect(screen.getByTestId('spec-intent-save')).toBeDisabled()
    expect(screen.getByText('Worded by the agent')).toBeInTheDocument()
  })

  it('accepts a criterion, leaves a question to the agent and saves, each through its own call', async () => {
    const { calls, now } = await panel(standingOf(intent({ openQuestions: [{ question: 'Comma or semicolon?' }] })), (call, state) => {
      if (call.path.endsWith('/record/accept')) state.current = standingOf(intent({ openQuestions: [{ question: 'Comma or semicolon?' }], criteria: state.current.record.criteria.map((criterion) => ({ ...criterion, accepted: true })) }))
      if (call.path.endsWith('/record/intent')) state.current = standingOf({ ...state.current.record, openQuestions: [{ question: 'Comma or semicolon?', delegated: true }], readerSeen: {} })
      if (call.path.endsWith('/record/save')) state.current = standingOf({ ...state.current.record, state: 'saved' })
      return undefined
    })
    fireEvent.click(screen.getByTestId('spec-intent-accept'))
    await waitFor(() => expect(screen.queryByTestId('spec-intent-accept')).not.toBeInTheDocument())
    fireEvent.click(screen.getByTestId('spec-intent-delegate'))
    await waitFor(() => expect(screen.getByTestId('spec-intent-ready')).toHaveTextContent('a fresh reader has read it'))
    fireEvent.click(screen.getByTestId('spec-intent-save'))
    await waitFor(() => expect(screen.getByTestId('spec-panel')).toHaveAttribute('data-spec-state', 'saved'))
    expect(calls).toEqual([
      { method: 'POST', path: '/tickets/7/record/accept', body: { ids: ['C1'] } },
      { method: 'PUT', path: '/tickets/7/record/intent', body: { openQuestions: [{ question: 'Comma or semicolon?', delegated: true }] } },
      { method: 'POST', path: '/tickets/7/record/save', body: {} },
    ])
    expect(now.current.record.state).toBe('saved')
    expect(screen.getByTestId('spec-panel-build')).toBeInTheDocument()
  })

  it('puts a reader’s mark beside what it is about, and settles it by using its suggestion or saying it is fine', async () => {
    const marked = intent({ criteria: [{ id: 'C1', text: 'The export is fast.', kind: 'checkable', accepted: true, proposedBy: 'agent' }],
      marks: [{ id: 'M1', about: 'criterion', criterionId: 'C1', text: '“Fast” sets no time.', suggestion: 'The download starts within 2 s for 10,000 rows.', state: 'open', at: '' }, { id: 'M2', about: 'coverage', text: 'Nothing says the file downloads.', suggestion: 'Pressing Export downloads the CSV.', state: 'open', at: '' }, { id: 'M3', about: 'question', text: 'All pages or the visible one?', state: 'open', at: '' }] })
    const { calls } = await panel(standingOf(marked))
    const criterion = screen.getByTestId('spec-intent-criterion')
    expect(within(criterion).getByTestId('spec-mark')).toHaveTextContent('“Fast” sets no time.')
    expect(within(screen.getByTestId('spec-intent-loose-marks')).getAllByTestId('spec-mark')).toHaveLength(2)
    expect(screen.getByTestId('spec-intent-save')).toBeDisabled()
    fireEvent.click(within(criterion).getByTestId('spec-mark-apply'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ method: 'PUT', path: '/tickets/7/record/intent', body: { criteria: [{ id: 'C1', text: 'The download starts within 2 s for 10,000 rows.', kind: 'checkable' }] } })
    // A coverage mark asks for a criterion that is missing: adding it answers the mark.
    await waitFor(() => expect(screen.getAllByTestId('spec-mark-apply')[1]).not.toBeDisabled())
    fireEvent.click(screen.getAllByTestId('spec-mark-apply')[1]!)
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[1]!.body).toEqual({ criteria: [{ id: 'C1', text: 'The export is fast.', kind: 'checkable' }, { text: 'Pressing Export downloads the CSV.' }] })
    expect(calls[2]).toEqual({ method: 'POST', path: '/tickets/7/record/marks/M2/dismiss', body: {} })
    await waitFor(() => expect(screen.getAllByTestId('spec-mark-dismiss')[2]).not.toBeDisabled())
    fireEvent.click(screen.getAllByTestId('spec-mark-dismiss')[2]!)
    await waitFor(() => expect(calls).toHaveLength(4))
    expect(calls[3]!.path).toBe('/tickets/7/record/marks/M3/dismiss')
  })

  it('lets the person answer a question the reader asked, or leave it to the agent', async () => {
    const marked = intent({ criteria: [{ id: 'C1', text: 'The export is fast.', kind: 'checkable', accepted: true, proposedBy: 'person' }],
      marks: [{ id: 'M1', about: 'question', text: 'Comma or semicolon?', state: 'open', at: '' }, { id: 'M2', about: 'question', text: 'Which columns?', state: 'open', at: '' }] })
    const { calls } = await panel(standingOf(marked))
    const answers = screen.getAllByTestId('spec-mark-answer')
    expect(answers).toHaveLength(2)
    expect(screen.getAllByTestId('spec-mark-delegate')[0]).toHaveTextContent('Leave it to the agent')
    fireEvent.focus(answers[0]!)
    fireEvent.change(answers[0]!, { target: { value: 'Comma.' } })
    fireEvent.blur(answers[0]!)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ method: 'POST', path: '/tickets/7/record/marks/M1/answer', body: { answer: 'Comma.' } })
    await waitFor(() => expect(screen.getAllByTestId('spec-mark-delegate')[1]).not.toBeDisabled())
    fireEvent.click(screen.getAllByTestId('spec-mark-delegate')[1]!)
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]).toEqual({ method: 'POST', path: '/tickets/7/record/marks/M2/answer', body: { delegated: true } })
    // A mark about a criterion is not a question: it has no answer of its own.
    expect(screen.getAllByTestId('spec-mark')).toHaveLength(2)
  })

  it('starts Auto Check with criteria and questions pending, shows the pass it is on, and can stop it', async () => {
    const pending = intent({ openQuestions: [{ question: 'Comma or semicolon?' }] })
    const running = { state: 'running' as const, pass: 2, maxPasses: 4, startedAt: '', changes: [{ kind: 'accepted' as const, pass: 0, criterionId: 'C1', text: 'x' }] }
    const { calls } = await panel(standingOf(pending), (call, state) => {
      if (call.path.endsWith('/record/auto-check')) state.current = standingOf({ ...pending, autoCheck: running })
      if (call.path.endsWith('/auto-check/stop')) state.current = standingOf({ ...pending, autoCheck: { ...running, state: 'stopped', reason: 'person' } })
      return undefined
    })
    fireEvent.click(screen.getByTestId('spec-auto-check'))
    expect(await screen.findByTestId('spec-auto-check-running')).toHaveTextContent('Auto Check · pass 2 of 4')
    expect(screen.queryByTestId('spec-intent-save')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('spec-auto-check-stop')).not.toBeDisabled())
    fireEvent.click(screen.getByTestId('spec-auto-check-stop'))
    const report = await screen.findByTestId('spec-auto-check-report')
    expect(report).toHaveTextContent('Auto Check · 2 passes')
    expect(report).toHaveTextContent('You stopped it.')
    expect(calls.map((call) => call.path)).toEqual(['/tickets/7/record/auto-check', '/tickets/7/record/auto-check/stop'])
  })

  it('does not offer Auto Check while something only the person can write is missing', async () => {
    await panel(standingOf(intent({ outcome: '' })))
    expect(screen.getByTestId('spec-auto-check')).toBeDisabled()
  })

  it('lists, once saved, what Auto Check settled without the person', async () => {
    await panel(standingOf(specRecord({ autoCheck: { state: 'saved', pass: 3, maxPasses: 4, startedAt: '', endedAt: '', changes: [{ kind: 'reworded', pass: 1, criterionId: 'C1', text: 'Within 2 s.', before: 'Fast.' }, { kind: 'delegated', pass: 1, text: 'Which files?' }] } })))
    const report = screen.getByTestId('spec-auto-check-report')
    expect(report).toHaveTextContent('Auto Check · 3 passes')
    expect(report).toHaveTextContent('1 criterion reworded · 1 question left to the agent')
    expect(within(report).getByText('Fast.').tagName).toBe('DEL')
  })

  it('tells a refusal with its reason, and a failure of Specrails as such', async () => {
    let status = 409
    await panel(standingOf(intent({ criteria: [{ id: 'C1', text: 'x', kind: 'checkable', accepted: true, proposedBy: 'person' }], readerSeen: { body: 'h', criteria: {} } })), (call) => call.path.endsWith('/record/check')
      ? { status, body: status === 409 ? { error: 'not-an-intent', detail: 'This Spec is already saved.' } : { error: 'specrails_failure', detail: 'The Intent could not be read.' } } : undefined)
    fireEvent.click(screen.getByTestId('spec-intent-check'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
    expect(notifyError.mock.calls[0]).toEqual(['That could not be done', expect.objectContaining({ detail: 'This Spec is already saved.' })])
    status = 502
    await waitFor(() => expect(screen.getByTestId('spec-intent-check')).not.toBeDisabled())
    fireEvent.click(screen.getByTestId('spec-intent-check'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(2))
    expect(notifyError.mock.calls[1]![0]).toBe('Specrails itself failed. Nothing you did caused it.')
    expect(notifyError.mock.calls[1]![1]).toMatchObject({ detail: 'The Intent could not be read.' })
  })

  it('says why a save was refused when the fresh reader left marks, without dumping them (the card shows them)', async () => {
    await panel(standingOf(intent({ criteria: [{ id: 'C1', text: 'x', kind: 'checkable', accepted: true, proposedBy: 'person' }] })), (call) => call.path.endsWith('/record/save')
      ? { status: 409, body: { error: 'not-sufficient', detail: 'The reader left marks that are neither resolved nor dismissed.', details: ['M1: one', 'M2: two'] } } : undefined)
    fireEvent.click(screen.getByTestId('spec-intent-save'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
    expect(notifyError.mock.calls[0]![0]).toBe('Not saved: the fresh reader left 2 marks. Use their suggestions, mark them as fine, or change the Intent.')
    expect(notifyError.mock.calls[0]![1]).not.toHaveProperty('detail')
  })
})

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

  it('lets the person answer an amendment the agent asked for', async () => {
    const pending = { id: 'A1', change: 'changed' as const, criterionId: 'C1', before: 'There is an Export button.', after: 'There is an Export menu.', reason: 'The toolbar has no room.', at: '', by: 'agent' as const, state: 'pending' as const }
    const { calls } = await panel(building({ amendments: [pending] }, { gaps: [{ kind: 'amendment', text: '', refs: ['A1'] }] }))
    const task = screen.getByTestId('spec-task-amendment')
    expect(task).toHaveTextContent('The agent asks to change C1')
    expect(task).toHaveTextContent('The toolbar has no room.')
    // As long as what it asks is, it would cover the criteria that it is about.
    expect(screen.getByTestId('spec-person-tasks').parentElement).toHaveAttribute('data-sticky', 'false')
    fireEvent.click(within(task).getByTestId('spec-amendment-reject'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ method: 'POST', path: '/tickets/7/record/amendments/A1/decide', body: { accept: false } })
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
    expect(screen.getAllByTestId('spec-task-redeliver').at(-1)).toHaveTextContent('There is work since the delivery that is not in the pull request yet.')
    fireEvent.click(screen.getAllByTestId('spec-redeliver').at(-1)!)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/tickets/7/build/deliver', body: { byPerson: true } })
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

  it('hands a rail back to the person, and a live build to a rail', async () => {
    const { calls } = await panel(building({ mode: 'alone' }, { standing: 'working', usage: { workedMs: 1000, spentUsd: null, turns: 1, turnLive: true, held: 'no' } }), undefined, 'conv-1')
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Working alone')
    expect(screen.queryByTestId('spec-person-tasks')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-go-live'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]!.body).toEqual({ mode: 'live', conversationId: 'conv-1' })
  })
})

describe('a saved Spec of a chain, in the panel', () => {
  const member = (id: number, state: string, finished = false) => ({ id, title: `Spec ${id}`, state, criteria: { total: 1, proven: 0 }, finished })
  const chain = (state: string, members: unknown[]) => ({ id: 'K3', name: 'Tetris 3D', state, standing: state === 'running' ? 'working' : 'ready', total: members.length, done: 0, createdAt: '', updatedAt: '', members })
  const withChains = (chains: unknown[]) => (call: Call) => call.path.endsWith('/spec-chains') ? { body: { chains } } : undefined

  it('offers to build the first one of a chain not launched, saying that the chain then gets going', async () => {
    await panel(standingOf(specRecord({ state: 'saved' })), withChains([chain('draft', [member(7, 'saved'), member(8, 'saved')])]))
    await waitFor(() => expect(screen.getByTestId('spec-panel-build')).toHaveTextContent('It is the first of its chain «Tetris 3D»: building it gets the chain going'))
    expect(screen.getByTestId('spec-build-alone')).toBeInTheDocument()
  })

  it('offers no start to a later one: it says which it comes after, or that the running chain starts it', async () => {
    const { calls } = await panel(standingOf(specRecord({ state: 'saved' })), withChains([chain('draft', [member(6, 'saved'), member(7, 'saved')])]))
    expect(await screen.findByTestId('spec-panel-chain-order')).toHaveTextContent('It comes after #6 in its chain «Tetris 3D»: launch the chain, and its Specs are built in order.')
    expect(screen.queryByTestId('spec-build-alone')).not.toBeInTheDocument()
    expect(screen.queryByTestId('spec-build-live')).not.toBeInTheDocument()
    expect(calls).toEqual([])
  })

  it('leaves a saved Spec of a running chain to the chain', async () => {
    await panel(standingOf(specRecord({ state: 'saved' })), withChains([chain('running', [member(6, 'building'), member(7, 'saved')])]))
    expect(await screen.findByTestId('spec-panel-chain-order')).toHaveTextContent('The chain «Tetris 3D» starts it when its turn comes.')
    expect(screen.queryByTestId('spec-build-alone')).not.toBeInTheDocument()
  })
})

describe('a Spec that stopped or was delivered, in the panel', () => {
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

  it('shows the words the agent wrote when it stopped for something only a person has', async () => {
    await panel(standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'personOnly', reason: 'Necesito la clave de la API de pagos.', at: '' } })))
    expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent('Stopped by: What only a person has')
    expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent('Necesito la clave de la API de pagos.')
  })

  it('links a delivery’s pull request and says when the work stayed on a local branch', async () => {
    await panel(standingOf(specRecord({ state: 'delivered', mode: 'alone', delivery: { deliveredAt: '', commits: ['c'], withOpenFindings: true, pullRequests: [{ repositoryId: 'app', branch: 'spec/7-export', prUrl: 'https://example.test/pr/1' }, { repositoryId: 'docs', branch: 'spec/7-export', local: true }] } }), { standing: 'delivered' }))
    expect(screen.getByTestId('spec-panel-pr')).toHaveTextContent('Pull request')
    expect(screen.getByTestId('spec-delivery-notes')).toHaveTextContent('This repository has no remote: the work is committed on the branch spec/7-export.')
    expect(screen.getByTestId('spec-delivery-notes')).toHaveTextContent('Delivered with review findings that still block.')
    expect(screen.queryByTestId('spec-panel-mode-switch')).not.toBeInTheDocument()
    expect(screen.getByTestId('spec-panel-open-conversation')).toBeInTheDocument()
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
      expect(row).toHaveTextContent('#28 is not of this project')
      expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('Specrails does not read it, merge it or close it.')
      expect(within(row).queryByTestId('spec-merge-action')).not.toBeInTheDocument()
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

    it.each([['missionElsewhere', 'Its mission is on another computer', 'go on with the mission here first'], ['missionArchived', 'Its mission is archived', 'restore the mission and launch it again']] as const)('tells a Spec stopped because nobody can go on in its mission (%s), and what to do about it', async (rule, name, advice) => {
      await panel(standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule, reason: 'Its mission goes on in Tower.', at: '' } })))
      expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent(`Stopped by: ${name}`)
      expect(screen.getByTestId('spec-task-stopped')).toHaveTextContent(advice)
    })

    it('says why it cannot be merged yet, and keeps the button off', async () => {
      const { calls } = await panel(delivered(), (call) => call.method === 'GET' && call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'waiting', reason: 'checks-pending', pullRequests: [pr('checks-pending')] } } } : undefined)
      const row = await screen.findByTestId('spec-merge')
      expect(row).toHaveTextContent('#28 cannot be merged yet')
      expect(within(row).getByTestId('spec-merge-detail')).toHaveTextContent('Its checks are still running.')
      expect(within(row).getByTestId('spec-merge-action')).toBeDisabled()
      expect(calls).toEqual([])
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
        const { unmount } = render(<div />)
        unmount()
        specStandingStore.reset()
        await panel(delivered(), (call) => call.path === '/tickets/7/build/merge' ? { body: { merge: { state: 'waiting', reason, resolver: 7, pullRequests: [pr(reason)] } } } : undefined)
        const rows = await screen.findAllByTestId('spec-merge')
        expect(within(rows[rows.length - 1]!).getByTestId('spec-merge-action')).toHaveTextContent(label)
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

    const chainWith = (over: Record<string, unknown>) => ({ id: 'K1', name: 'Synthwave', state: 'running', standing: 'checks', total: 2, done: 1, createdAt: '', updatedAt: '', members: [{ id: 6, title: 'x', state: 'delivered', criteria: { total: 1, proven: 1 }, finished: true }, { id: 7, title: 'y', state: 'delivered', criteria: { total: 1, proven: 1 }, finished: false }], ...over })

    it('on a Spec of a chain, says it is merged with its chain until every Spec of it finished', async () => {
      const { calls } = await panel(delivered(), (call) => call.path.endsWith('/spec-chains') ? { body: { chains: [chainWith({})] } } : undefined)
      expect(await screen.findByTestId('spec-merge-with-chain')).toHaveTextContent('It is merged with its chain «Synthwave» once every Spec of it has finished.')
      expect(screen.queryByTestId('spec-merge')).not.toBeInTheDocument()
      expect(calls).toEqual([])
    })

    it('on a Spec of a finished chain, merges the chain\'s pull request from there', async () => {
      const { calls } = await panel(delivered(), (call) => {
        if (call.path.endsWith('/spec-chains')) return { body: { chains: [chainWith({ state: 'done', standing: 'done', done: 2, prUrl: URL_ })] } }
        if (call.path === '/spec-chains/K1/merge') return call.method === 'GET' ? { body: { merge: { state: 'ready', chain: 'K1', pullRequests: [pr('ready')] } } } : { body: { merged: [URL_], queued: [], closed: [6, 7], merge: { state: 'merged', pullRequests: [pr('merged')] } } }
        return undefined
      })
      const row = await screen.findByTestId('spec-merge')
      expect(within(row).getByTestId('spec-merge-chain')).toHaveTextContent('With its chain «Synthwave»: one pull request for all its Specs.')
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
    const criteria = screen.queryByTestId('spec-criteria') ?? screen.getByTestId('spec-intent-editor')
    expect(criteria.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('restores a discarded Spec', async () => {
    const { calls } = await panel(standingOf(specRecord({ state: 'discarded' })))
    fireEvent.click(screen.getByTestId('spec-restore'))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]!.path).toBe('/tickets/7/record/restore')
  })
})
