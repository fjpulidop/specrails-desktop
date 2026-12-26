import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', async () => ({ useSharedWebSocket: (await import('../../intent-card/__tests__/fake-socket')).useFakeSocket }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))

import { appAttention } from '../../../../../lib/attention/app-attention'
import type { AttentionEvent } from '../../../../../lib/attention/attention-center'
import { cloudStore } from '../../../../cloud-profiles/lib/cloud-store'
import { useSpecChains, useSpecChainsSync } from '../../../hooks/useSpecChains'
import { agreementStore } from '../../../lib/agreement-store'
import { specStandingStore } from '../../../lib/spec-standing-store'
import type { IntentView, ReaderMark, SpecRecord } from '../../../lib/spec-record'
import { begin, end, leave, note, person, press, reading, settled, typeIn, wait } from '../../intent-card/__tests__/card-harness'
import { fakeSocket } from '../../intent-card/__tests__/fake-socket'
import { archived, intentRecord, intentStanding, separator } from '../../intent-card/__tests__/intent-fixtures'
import { KeptAgreements } from '../../intent-card/KeptAgreements'
import { specRecord, standingOf } from '../../spec-panel/__tests__/spec-panel-fixtures'
import { PlanPanel } from '../PlanPanel'
import { planHost, type PlanHost } from './chain-fixtures'

let told: AttentionEvent[]
beforeEach(() => {
  begin(); notifyError.mockReset(); told = []
  vi.spyOn(appAttention, 'dispatch').mockImplementation(async (event) => { told.push(event); return 'none' })
})
afterEach(end)

const one = (over: Partial<SpecRecord> = {}): SpecRecord => intentRecord({ id: 11, ...over })
const two = (over: Partial<SpecRecord> = {}): SpecRecord => intentRecord({
  id: 12, title: 'Import the customers', outcome: 'A file fills the list.', decisions: [], found: undefined, outOfScope: [], constraints: [], seeing: 'Choose a file and see the list.',
  criteria: [{ id: 'C1', text: 'Repeated customers are not added twice.', kind: 'checkable', accepted: false, proposedBy: 'agent' }], ...over,
})
const words = (item: Element | null): string | undefined => item?.textContent?.replace(/\s+/g, ' ')
const mark: ReaderMark = { id: 'M1', about: 'coverage', text: 'Nothing says what a wrong file does.', state: 'open', at: '' }

/** The plan's panel as its mission shows it, in a window that keeps its chains current and goes on with what was pressed. */
function Window() {
  useSpecChainsSync()
  const [chain] = useSpecChains('p1')
  return <><KeptAgreements />{chain && <PlanPanel projectId="p1" chain={chain} conversationId="conv-1" />}</>
}
async function plan(records: SpecRecord[], view: Partial<IntentView> = {}, answer?: Parameters<typeof planHost>[2], over?: Parameters<typeof planHost>[3]): Promise<PlanHost> {
  const host = planHost(records.map((record) => record.state === 'intent' ? intentStanding(record, view.stage ? { stage: view.stage } : {}) : standingOf(record)), view, answer, over)
  render(<Window />)
  await waitFor(() => expect(screen.getAllByTestId('plan-step').filter((step) => step.hasAttribute('data-stage') || step.hasAttribute('data-spec-state'))).toHaveLength(records.length))
  return host
}
/** The host says that the plan, and every step of it, changed. */
async function becomes(host: PlanHost, records: SpecRecord[], view: Partial<IntentView>): Promise<void> {
  host.view = { ...host.view, ...view }
  host.specs = records.map((record) => intentStanding(record, { stage: host.view.stage }))
  for (const { record, summary } of host.specs) fakeSocket.send({ type: 'spec_record_updated', projectId: 'p1', ticketId: record.id, summary })
  fakeSocket.send({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: host.chain() })
  await settled()
}
/** What was agreed to, without the names of the presses. */
const agreed = (host: PlanHost): unknown[] => host.calls.filter((call) => call.path === '/spec-chains/K1/agree').map((call) => ({ ...(call.body as object), press: undefined }))
const takenBack = (host: PlanHost): unknown[] => host.calls.filter((call) => call.path === '/spec-chains/K1/undo').map((call) => call.body)
const step = (id: number): HTMLElement => screen.getAllByTestId('plan-step').find((item) => item.getAttribute('data-spec-id') === String(id))!
const openStep = (id: number): void => press(within(step(id)).getByTestId('plan-step-toggle'))
const moveUp = async (id: number): Promise<void> => { press(`chain-member-more-${id}`); fireEvent.click(await screen.findByTestId(`chain-member-up-${id}`)) }

/**
 * What the host does with the gesture when nothing stands in its way. While a step is being read, or nobody has read it, it
 * keeps it (`goesOn` is when it has been read), and it lets go of it when they think better of it.
 */
const accepts: NonNullable<Parameters<typeof planHost>[2]> = (call, host) => {
  if (call.path === '/spec-chains/K1/undo' && (call.body as { waiting?: true }).waiting) { host.over = { ...host.over, kept: null }; return { body: { chain: host.chain() } } }
  if (call.path !== '/spec-chains/K1/agree') return undefined
  const { then } = call.body as { then: 'alone' | 'save' }
  if (['checking', 'unread'].includes(host.view.stage)) { host.over = { ...host.over, kept: { then } }; return { body: { chain: host.chain(), kept: { then } } } }
  agree(host, then)
  return { body: { chain: host.chain() } }
}
function agree(host: PlanHost, then: 'alone' | 'save'): void {
  const goes = then === 'alone'
  host.specs = host.specs.map(({ record }, index) => standingOf(goes && index === 0 ? { ...record, state: 'building', mode: 'alone', conversationId: 'conv-9' } : { ...record, state: 'saved' }))
  host.over = goes ? { state: 'running', standing: 'working', current: host.specs[0]!.record.id } : {}
}
/** It has been read and says the same: the host goes on with the yes it kept. */
async function goesOn(host: PlanHost): Promise<void> {
  const kept = host.over.kept
  expect(kept).toBeTruthy()
  agree(host, kept!.then as 'alone' | 'save')
  for (const { record, summary } of host.specs) fakeSocket.send({ type: 'spec_record_updated', projectId: 'p1', ticketId: record.id, summary })
  fakeSocket.send({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: host.chain() })
  await settled()
}

describe('a plan they have not agreed to', () => {
  it('is its steps in order, what each does, and one list of what only they can decide', async () => {
    await plan([one({ openQuestions: [separator()] }), two({ openQuestions: [archived()], completes: 'which columns the file has, once step 1 is built' })], { stage: 'asks' })
    expect(screen.getByTestId('chain-name')).toHaveTextContent('Customers')
    expect(screen.getByTestId('spec-intent-state-words')).toHaveTextContent('One question waits for you')
    expect(screen.getAllByTestId('plan-step').map((item) => within(item).getByTestId('plan-step-toggle').textContent)).toEqual([
      // With the recommended answer, one criterion more.
      `1Export the customers ${one().outcome}5 criteria`,
      '2Import the customers A file fills the list.1 criterion · Its last criteria are written later: which columns the file has, once step 1 is built',
    ])
    expect(screen.getAllByTestId('spec-intent-question').map((item) => words(item.querySelector('p')))).toEqual(['What separates the columns? Step 1', 'Do the archived customers go in the file? Step 2 Answer this first'])
    expect(screen.getAllByTestId('spec-intent-decision').map(words)).toEqual(['The button goes at the top, beside the search. Step 1', 'The file is named with the day: customers-2026-12-18.csv. Step 1'])
  })

  it('opens a step to read the rest of it and to correct it there', async () => {
    const host = await plan([one(), two()])
    expect(screen.queryByTestId('spec-intent-criterion')).not.toBeInTheDocument()
    openStep(12)
    expect(within(step(12)).getByTestId('spec-intent-criterion')).toHaveTextContent('Repeated customers are not added twice.')
    expect(within(step(12)).getByTestId('spec-intent-seeing')).toHaveTextContent('Choose a file and see the list.')
    leave(typeIn(within(step(12)).getByTestId<HTMLTextAreaElement>('spec-intent-outcome'), 'A file adds customers.'))
    await waitFor(() => expect(host.calls).toEqual([{ method: 'PUT', path: '/tickets/12/record/intent', body: { outcome: 'A file adds customers.' } }]))
  })

  it('shows how a step will look without opening it', async () => {
    const drawing: Parameters<typeof planHost>[2] = (call) => call.path === '/tickets/12/record/sketch' ? { body: { html: '<h1>Import</h1>', hash: 'h1' } } : undefined
    await plan([one(), two({ sketch: { hash: 'h1', at: '', note: 'Where the file goes' } })], {}, drawing)
    expect(step(12)).toHaveAttribute('data-open', 'false')
    expect(within(await within(step(12)).findByTestId('spec-intent-sketch')).getByTitle('Where the file goes')).toBeInTheDocument()
    expect(within(step(11)).queryByTestId('spec-intent-sketch')).not.toBeInTheDocument()
    openStep(12)
    expect(within(step(12)).getAllByTestId('spec-intent-sketch')).toHaveLength(1)
  })

  it('answers a question in the step it belongs to', async () => {
    const host = await plan([one(), two({ openQuestions: [archived()] })], { stage: 'asks' })
    fireEvent.click(screen.getAllByTestId('spec-intent-option')[1]!)
    await waitFor(() => expect(host.calls).toEqual([{ method: 'PUT', path: '/tickets/12/record/intent/item', body: { question: 0, asked: 'Do the archived customers go in the file?', option: 1, chosen: 'All of them' } }]))
  })

  it('has its order changed, and a step taken out, before anything of it is built', async () => {
    const host = await plan([one(), two()])
    await moveUp(12)
    await waitFor(() => expect(host.calls.at(-1)).toEqual({ method: 'PUT', path: '/spec-chains/K1', body: { specs: [12, 11] } }))
    fireEvent.click(screen.getByTestId('chain-member-more-11'))
    fireEvent.click(await screen.findByTestId('chain-member-out-11'))
    await waitFor(() => expect(host.calls.at(-1)).toEqual({ method: 'PUT', path: '/spec-chains/K1', body: { specs: [12] } }))
  })

  it('shows a step that is saved already as what it is, and its Spec when they pick it', async () => {
    await plan([specRecord({ id: 10, title: 'The list' }), one()])
    expect(step(10)).toHaveTextContent('1The listSaved')
    expect(screen.queryByTestId('spec-panel')).not.toBeInTheDocument()
    fireEvent.click(within(step(10)).getByRole('button', { name: 'Open #10' }))
    expect(await screen.findByTestId('spec-panel')).toHaveAttribute('data-spec-id', '10')
    // The rest of the plan is still agreed to with its own gesture.
    expect(screen.getByTestId('spec-intent-alone')).toBeInTheDocument()
  })

  it('is only read while another computer has it', async () => {
    cloudStore.apply({ enabled: true, session: 'in', builds: [{ projectId: 'p1', item: { chain: 'K1' }, computer: { id: 'd2', name: 'Studio', here: false, lastSeenAt: new Date().toISOString() } }] })
    await plan([one({ openQuestions: [separator()] }), two()])
    openStep(11)
    for (const control of ['spec-intent-gesture', 'spec-intent-option', 'spec-intent-add', 'chain-more', 'chain-member-more-11']) expect(screen.queryByTestId(control)).not.toBeInTheDocument()
    expect(within(screen.getByTestId('spec-plan-card')).queryByRole('textbox')).not.toBeInTheDocument()
  })
})

describe('the one gesture of a plan', () => {
  it('accepts all its steps and builds them alone, in order; the first one is what they see next', async () => {
    const host = await plan([one(), two()], {}, accepts)
    expect(screen.getByTestId('spec-intent-alone')).toHaveTextContent('Build the plan')
    press('spec-intent-alone')
    await waitFor(() => expect(screen.getByTestId('spec-panel')).toHaveAttribute('data-spec-id', '11'))
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'p1' }])
    expect(screen.queryByTestId('spec-plan-card')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('chain-member').map((row) => row.getAttribute('data-spec-state'))).toEqual(['building', 'saved'])
  })

  it('only saves them', async () => {
    const host = await plan([one(), two()], {}, accepts)
    press('spec-intent-save')
    await waitFor(() => expect(screen.getByTestId('chain-launch')).toBeInTheDocument())
    expect(agreed(host)).toEqual([{ then: 'save', seen: 'p1' }])
  })

  it('waits for the answer nobody can recommend, whichever step asks it, and takes them to it', async () => {
    const host = await plan([one({ openQuestions: [separator()] }), two({ openQuestions: [archived()] })], { stage: 'asks' }, accepts)
    expect(screen.getByTestId('spec-intent-alone')).toHaveAccessibleDescription('It waits for your answer to one question')
    press('spec-intent-alone'); await settled()
    expect(agreed(host)).toEqual([])
    expect(within(screen.getAllByTestId('spec-intent-question')[1]!).getAllByTestId('spec-intent-option')[0]).toHaveFocus()
  })

  it('says which step does not say enough, and opens it there', async () => {
    const host = await plan([one(), two({ outcome: '' })], { stage: 'incomplete' }, accepts)
    expect(note()).toHaveTextContent('Step 2: It does not say what will be true when it is done.')
    press('spec-intent-alone'); await settled()
    expect(agreed(host)).toEqual([])
    expect(step(12)).toHaveAttribute('data-open', 'true')
    expect(within(step(12)).getByTestId('spec-intent-outcome')).toHaveFocus()
  })

  it('waits in Specrails while any step is being read, and is done when all of them have been', async () => {
    const host = await plan([one({ reading }), two({ reading })], { stage: 'checking' }, accepts)
    press('spec-intent-alone'); await settled()
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'p1' }])
    expect(screen.getByTestId('spec-intent-alone')).toHaveTextContent('As soon as it is read')
    await goesOn(host)
    await waitFor(() => expect(screen.queryByTestId('spec-plan-card')).not.toBeInTheDocument())
    expect([agreed(host).length, agreementStore.read('p1', 'K1'), told]).toEqual([1, null, []])
  })

  it('is shown here too when they gave it on the phone or in words, and taken back with the same button', async () => {
    const host = await plan([one({ reading }), two({ reading })], { stage: 'checking' }, accepts, { kept: { then: 'alone' } })
    expect(screen.getByTestId('spec-intent-alone')).toHaveTextContent('As soon as it is read')
    press('spec-intent-alone')
    await waitFor(() => expect(screen.getByTestId('spec-intent-alone')).toHaveTextContent('Build the plan'))
    expect([takenBack(host), agreed(host)]).toEqual([[{ waiting: true }], []])
  })

  it('is not done with a step that changed meanwhile: it says which, here or wherever they are', async () => {
    const host = await plan([one({ reading }), two({ reading })], { stage: 'checking' }, accepts)
    press('spec-intent-alone'); await settled()
    person.see(false)
    host.over = { kept: null }
    await becomes(host, [one(), two({ outcome: 'A file fills the list, and says how many.' })], { stage: 'ready', version: 'p2' })
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    expect(step(12)).toHaveTextContent('Changed')
    expect(step(11)).not.toHaveTextContent('Changed')
    expect(told).toMatchObject([{ category: 'question', body: 'Customers' }])
  })

  it('that waited and did not go ahead is told after the window was closed too, with what is not as they had it', async () => {
    const lapsed = { then: 'live' as const, why: 'changed' as const, at: '2026-12-22T10:01:00.000Z' }
    const host = planHost([intentStanding(one(), {}, { had: one() }), intentStanding(two({ outcome: 'A file fills the list, and says how many.' }), {}, { had: two() })], {}, accepts, { lapsed })
    render(<Window />)
    await waitFor(() => expect(note()).toHaveTextContent('“Build the plan” did not go ahead: it has changed since. Read it again before you go on'))
    expect(step(12)).toHaveTextContent('Changed')
    expect(step(11)).not.toHaveTextContent('Changed')
    // What the reading left is open in its step, and the same press goes on without it.
    host.over = { lapsed: { then: 'save', why: 'marks', at: '2026-12-22T10:02:00.000Z' } }
    await becomes(host, [one(), two({ marks: [mark] })], { version: 'p3' })
    expect(note()).toHaveTextContent('“Just save it” did not go ahead: Auto Check would still change one thing. Press again to go on with it as it is')
    expect(within(step(12)).getByTestId('spec-mark')).toHaveTextContent('Nothing says what a wrong file does.')
    press('spec-intent-save'); await settled()
    expect(agreed(host)).toEqual([{ then: 'save', seen: 'p3' }])
  })

  it('is not done in another order, or with a step more or one less: it says which', async () => {
    const waits = [one({ reading }), two({ reading })], three = intentRecord({ id: 13, title: 'Merge the repeated ones', careful: ['it cannot be undone.'] })
    const host = await plan(waits, { stage: 'checking' }, accepts)
    const fresh = (): string[] => screen.getAllByTestId('plan-step').map((item) => within(item).getByTestId('plan-step-toggle').dataset.fresh ?? '')
    /** It has been read, and it is not what they agreed to: the host lets go of their yes. */
    const isRead = (records: SpecRecord[], version: string): Promise<void> => { host.over = { kept: null }; return becomes(host, records, { stage: 'ready', version }) }
    press('spec-intent-alone'); await settled()
    await isRead([two(), one()], 'p2')
    expect(fresh()).toEqual(['changed', 'changed'])
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    expect(within(step(12)).getByTestId('plan-step-toggle')).toHaveFocus()
    await becomes(host, [two({ reading }), one({ reading })], { stage: 'checking' })
    press('spec-intent-alone'); await settled()
    expect(fresh()).toEqual(['', ''])
    await isRead([two(), one(), three], 'p3')
    expect(fresh()).toEqual(['', '', 'new'])
    await becomes(host, [two({ reading }), one({ reading }), three], { stage: 'checking' })
    press('spec-intent-alone'); await settled()
    await isRead([two(), three], 'p4')
    expect(fresh()).toEqual(['', ''])
    expect(note()).toHaveTextContent('Something was taken out of it. Read it again before you go on')
    expect(agreed(host)).toHaveLength(3)
  })

  it('goes on when it was them who moved a step while it was being read', async () => {
    const host = await plan([one({ reading }), two({ reading })], { stage: 'checking' }, (call, host) => {
      if (call.path !== '/spec-chains/K1' || call.method !== 'PUT') return accepts(call, host)
      host.specs = (call.body as { specs: number[] }).specs.map((id) => host.specs.find(({ record }) => record.id === id)!)
      host.over = { kept: null }
      return undefined
    })
    press('spec-intent-alone'); await settled()
    await moveUp(12)
    await waitFor(() => expect(screen.getAllByTestId('plan-step').map((item) => item.dataset.specId)).toEqual(['12', '11']))
    expect(screen.getByTestId('spec-plan-card').querySelector('[data-fresh]')).toBeNull()
    // It comes back before the change gets there, and goes again with it.
    await waitFor(() => expect(host.calls.map((call) => call.path)).toEqual(['/spec-chains/K1/agree', '/spec-chains/K1/undo', '/spec-chains/K1', '/spec-chains/K1/agree']))
    await goesOn(host)
    await waitFor(() => expect(screen.queryByTestId('spec-plan-card')).not.toBeInTheDocument())
  })

  it('is not given with a step that could not be read again: it may say something else by now', async () => {
    let isBusy = false
    const host = await plan([one(), two()], {}, (call, host) => isBusy && call.method === 'GET' && call.path === '/tickets/12/build/state' ? { status: 503, body: { error: 'busy' } } : accepts(call, host))
    isBusy = true
    host.view = { ...host.view, version: 'p2' }
    host.specs = [intentStanding(one()), intentStanding(two({ outcome: 'A file REPLACES the list.' }))]
    fakeSocket.send({ type: 'spec_record_updated', projectId: 'p1', ticketId: 12, summary: host.specs[1]!.summary })
    await wait(60)
    press('spec-intent-alone'); await wait(80)
    expect(agreed(host)).toEqual([])
  })

  it('says at its foot a danger that a step has now', async () => {
    const host = await plan([one(), two()])
    await becomes(host, [one({ careful: ['it cannot be undone.'] }), two()], { version: 'p2' })
    expect(words(screen.getByTestId('spec-intent-careful'))).toBe('Careful: it cannot be undone. New')
  })

  it('opens what the reading left, in each step that has something, and the same press goes on without it', async () => {
    const host = await plan([one(), two()], { stage: 'unread' }, accepts)
    press('spec-intent-alone'); await settled()
    host.over = { kept: null }
    await becomes(host, [one(), two({ marks: [mark], readerSeen: {} })], { stage: 'ready', version: 'p2' })
    await waitFor(() => expect(note()).toHaveTextContent('Auto Check would still change one thing. Press again to go on with it as it is'))
    expect(within(step(12)).getByTestId('spec-mark')).toHaveTextContent('Nothing says what a wrong file does.')
    expect(step(11)).toHaveAttribute('data-open', 'false')
    press('spec-intent-alone')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'alone', seen: 'p1' }, { then: 'alone', seen: 'p2' }]))
  })

  it.each([
    ['no rail is free', 'spec-intent-alone', [{ then: 'alone', seen: 'p1' }], 'Every rail is busy (2 of 2). It will start when one is free'],
    ['they want other limits', 'spec-intent-limits', [], null],
  ])('goes through the dialog that launches a chain when %s: it saves the plan and launches it', async (_when, button, before, place) => {
    const host = await plan([one(), two()], {}, (call, host) => call.path === '/spec-chains/K1/agree' && !(call.body as { decided?: true }).decided ? { status: 409, body: { error: 'to-decide', detail: '', needs: { place: { running: 2, most: 2 } } } } : accepts(call, host))
    press(button)
    const dialog = await screen.findByTestId('chain-launch-dialog')
    if (place) expect(within(dialog).getByTestId('chain-launch-place')).toHaveTextContent(place)
    else expect(within(dialog).queryByTestId('chain-launch-place')).not.toBeInTheDocument()
    await within(dialog).findByTestId('spec-rule-minutes')
    await waitFor(() => expect(within(dialog).getByTestId('chain-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('chain-launch-confirm'))
    await waitFor(() => expect(host.calls.at(-1)).toMatchObject({ method: 'POST', path: '/spec-chains/K1/launch' }))
    expect(agreed(host)).toEqual([...before, { then: 'save', seen: 'p1', decided: true }])
  })

  it('says that it is saved and why it could not start', async () => {
    await plan([one(), two()], {}, (call, host) => {
      if (call.path !== '/spec-chains/K1/agree') return undefined
      host.specs = host.specs.map(({ record }) => standingOf({ ...record, state: 'saved' }))
      return { body: { chain: host.chain(), notStarted: { reason: 'The branch main could not be read.' } } }
    })
    press('spec-intent-alone')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('It is saved, but it could not start: The branch main could not be read.', expect.anything()))
  })
})

describe('Auto Check of a plan', () => {
  it('reads all of it when they ask, and stops when they say so', async () => {
    const host = await plan([one(), two()], { stage: 'unread' }, (call, host) => {
      if (call.path === '/spec-chains/K1/auto-check') { host.over = { autoCheck: { state: 'running', startedAt: '', total: 2, done: 0, current: 11, left: [] } }; return { body: { chain: host.chain() } } }
      return undefined
    })
    press('chain-auto-check')
    await waitFor(() => expect(host.calls).toEqual([{ method: 'POST', path: '/spec-chains/K1/auto-check', body: {} }]))
    await becomes(host, [one(), two()], {})
    expect(screen.getByTestId('spec-intent-state-words')).toHaveTextContent('Auto Check · Spec 1 of 2')
    expect(note()).toHaveTextContent('Auto Check is on it, and saves it when it ends')
    press('spec-intent-alone'); await settled()
    press('chain-auto-check-stop')
    await waitFor(() => expect(host.calls.map((call) => call.path)).toEqual(['/spec-chains/K1/auto-check', '/spec-chains/K1/auto-check/stop']))
  })

  it('says what it left for them once it is over', async () => {
    await plan([specRecord({ id: 11, title: 'Export the customers' }), two({ openQuestions: [archived()] })], { stage: 'asks' }, undefined, { autoCheck: { state: 'done', startedAt: '', total: 2, done: 2, left: [12] } })
    expect(screen.getByTestId('chain-auto-check-status')).toHaveTextContent('1 Intent is left for you: #12.')
  })

  it('says why a step could not be read, and when a yes to all of it is tried again', async () => {
    const failed = { state: 'failed' as const, round: 1, startedAt: '', detail: 'API Error', why: 'quota' as const }
    await plan([one(), two({ reading: failed })], { stage: 'failed' }, undefined, { kept: { then: 'alone', why: 'quota', again: new Date(2026, 11, 22, 9, 5).toISOString() } })
    expect(screen.getByTestId('spec-intent-failed-why')).toHaveTextContent('Nothing you did caused it. The provider’s usage limit is used up. Your yes stays. Next try at 09:05: once it is read, it goes on by itself.')
    expect(screen.getByTestId('spec-intent-alone')).toHaveTextContent('As soon as it is read')
  })

  it('tries again only the steps that could not be read', async () => {
    const failed = { state: 'failed' as const, round: 1, startedAt: '', detail: 'The model did not answer.' }
    const host = await plan([one(), two({ reading: failed })], { stage: 'failed' })
    host.specs = [intentStanding(one()), intentStanding(two({ reading: failed }), { stage: 'failed' })]
    await act(async () => { await Promise.all([11, 12].map((id) => specStandingStore.refresh('p1', id))) })
    expect(screen.getByTestId('spec-intent-state')).toHaveTextContent('The model did not answer.')
    press('chain-check')
    await waitFor(() => expect(host.calls).toEqual([{ method: 'POST', path: '/tickets/12/record/check', body: {} }]))
  })
})

describe('what they do to a plan while something else happens to it', () => {
  it('moves a step, or cannot be asked to, while a step is being read again', async () => {
    let over: () => void = () => undefined
    const isOver = new Promise<void>((resolve) => { over = resolve }), failed = { state: 'failed' as const, round: 1, startedAt: '', detail: '' }
    const host = await plan([one(), two({ reading: failed })], { stage: 'failed' }, (call, host) => {
      if (call.method === 'PUT' && call.path === '/spec-chains/K1') host.specs = (call.body as { specs: number[] }).specs.map((id) => host.specs.find(({ record }) => record.id === id)!)
      return undefined
    }), served = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { if (String(input).endsWith('/record/check')) await isOver; return served(input, init) }))
    press('chain-check'); await settled()
    if (!screen.getByTestId<HTMLButtonElement>('chain-member-more-12').disabled) {
      await moveUp(12)
      await waitFor(() => expect(host.calls.filter((call) => call.path === '/spec-chains/K1').map((call) => call.body)).toEqual([{ specs: [12, 11] }]))
    }
    over(); await settled()
  })

  it('says that an answer was not taken when its question has gone', async () => {
    await plan([one(), two({ openQuestions: [archived()] })], { stage: 'asks', asks: 1 }, (call, host) => {
      if (!call.path.endsWith('/intent/item')) return undefined
      host.specs = [host.specs[0]!, intentStanding(two())]
      host.view = { ...host.view, stage: 'ready', asks: 0, version: 'p2' }
      return { status: 409, body: { error: 'changed-since', detail: '' } }
    })
    press(screen.getAllByTestId('spec-intent-option')[0]!)
    await waitFor(() => expect(note()).toHaveTextContent('It has just changed. Read it again before you go on'))
  })
})

describe('the chain of a conversation, once it is launched', () => {
  const running = (current: number) => ({ state: 'running' as const, standing: 'working' as const, current })
  const undoing = async (answer: Parameters<typeof planHost>[2]): Promise<PlanHost> => {
    const host = planHost([standingOf(specRecord({ id: 11, state: 'building', mode: 'alone' }), { undoable: true }), standingOf(specRecord({ id: 12 }), { undoable: true })], {}, answer, running(11))
    render(<Window />)
    fireEvent.click(await screen.findByTestId('chain-undo'))
    return host
  }
  it('is taken back whole while nothing of it is built, with one Undo', async () => {
    const host = await undoing((call, host) => {
      if (call.path !== '/spec-chains/K1/undo') return undefined
      host.specs = [intentStanding(one()), intentStanding(two())]; host.over = {}
      return { body: { chain: host.chain() } }
    })
    expect(screen.queryByTestId('spec-undo-agree')).not.toBeInTheDocument()
    await waitFor(() => expect(host.calls).toEqual([{ method: 'POST', path: '/spec-chains/K1/undo', body: {} }]))
    await becomes(host, [one(), two()], {})
    expect(screen.getByTestId('spec-plan-card')).toBeInTheDocument()
  })
  it('says that it is late once a step has begun', async () => {
    await undoing((call) => call.path === '/spec-chains/K1/undo' ? { status: 409, body: { error: 'being-built', detail: 'Something was already done for #11.' } } : undefined)
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ detail: 'It is already being built. Stop the build, or ask for the change in the conversation.' })))
  })
  it('does not offer to take back what is half built', async () => {
    planHost([standingOf(specRecord({ id: 11, state: 'building', mode: 'alone' })), standingOf(specRecord({ id: 12 }), { undoable: true })], {}, undefined, running(11))
    render(<Window />)
    await screen.findByTestId('spec-panel')
    expect(screen.queryByTestId('chain-undo')).not.toBeInTheDocument()
  })
  it('shows the Spec that is being built, until they pick another', async () => {
    const host = planHost([standingOf(specRecord({ id: 11, state: 'closed' })), standingOf(specRecord({ id: 12, state: 'building', mode: 'alone' })), standingOf(specRecord({ id: 13 }))], {}, undefined, running(12))
    render(<Window />)
    const shown = async (id: string): Promise<void> => { await waitFor(() => expect(screen.getByTestId('spec-panel')).toHaveAttribute('data-spec-id', id)) }
    await shown('12')
    fireEvent.click(screen.getByRole('button', { name: 'Open #13' }))
    await shown('13')
    host.over = running(13)
    fakeSocket.send({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: host.chain() })
    fireEvent.click(screen.getByRole('button', { name: 'Open #11' }))
    await shown('11')
  })
})
