import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

const socket = vi.hoisted(() => {
  const handlers = new Map<string, (raw: unknown) => void>()
  return { handlers, value: { registerHandler: (id: string, handler: (raw: unknown) => void) => { handlers.set(id, handler) }, unregisterHandler: (id: string) => { handlers.delete(id) }, connectionStatus: 'connected' } }
})
vi.mock('../../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => socket.value }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
const toastInfo = vi.fn()
vi.mock('sonner', () => ({ toast: { info: (...args: unknown[]) => toastInfo(...args), success: vi.fn() } }))
let projects: unknown[] = []
vi.mock('../../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: 'p1', projects }) }))

import { appAttention } from '../../../../../lib/attention/app-attention'
import type { AttentionEvent } from '../../../../../lib/attention/attention-center'
import { OPEN_MISSION_EVENT } from '../../../../../lib/mission-events'
import { cloudStore } from '../../../../cloud-profiles/lib/cloud-store'
import { MissionWindowsProvider } from '../../../../missions/context/MissionWindowsContext'
import type { MissionWindowBridge, MissionWindowEvent, MissionWindowTransfer } from '../../../../missions/lib/mission-windows'
import { agreementStore } from '../../../lib/agreement-store'
import { movedSpecs } from '../../../lib/moved-specs'
import { specChainsStore } from '../../../lib/spec-chains-store'
import { specStandingStore } from '../../../lib/spec-standing-store'
import { specSummariesStore } from '../../../lib/spec-summaries-store'
import type { ReaderMark, SpecRecord, SpecStanding } from '../../../lib/spec-record'
import { SpecPanel } from '../../spec-panel/SpecPanel'
import { specRecord, standingOf, summaryOf } from '../../spec-panel/__tests__/spec-panel-fixtures'
import { KeptAgreements } from '../KeptAgreements'
import { resetFreshParts } from '../use-fresh-parts'
import { archived, eyes, intentHost, intentRecord, intentStanding, separator, type IntentHost } from './intent-fixtures'

let see: (inFront: boolean) => void
let opened: string[], told: AttentionEvent[]
/** What the clock is ahead: between two presses of a person there is a moment. */
let ahead = 0
const now = Date.now.bind(Date)
const hearOpen = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener
beforeEach(() => {
  specStandingStore.reset(); specChainsStore.reset(); specSummariesStore.reset(); agreementStore.reset(); movedSpecs.reset(); cloudStore.reset(); resetFreshParts()
  notifyError.mockReset(); toastInfo.mockReset(); localStorage.clear(); projects = []
  see = eyes()
  opened = []; told = []; ahead = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead)
  window.addEventListener(OPEN_MISSION_EVENT, hearOpen)
  vi.spyOn(appAttention, 'dispatch').mockImplementation(async (event) => { told.push(event); return 'none' })
})
afterEach(() => { window.removeEventListener(OPEN_MISSION_EVENT, hearOpen) })

/** The card in its mission, in a window that goes on with what was pressed. */
async function card(initial: SpecStanding, answer?: Parameters<typeof intentHost>[1], conversationId: string | null = 'conv-1'): Promise<IntentHost> {
  const host = intentHost(initial, answer)
  render(<><KeptAgreements /><SpecPanel projectId="p1" specId={initial.record.id} conversationId={conversationId} /></>)
  await screen.findByTestId('spec-intent-card')
  return host
}
const settled = (): Promise<void> => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 20) }))
/** The host says that it changed. */
async function becomes(host: IntentHost, next: SpecStanding): Promise<void> {
  host.now = next
  act(() => { for (const handler of [...socket.handlers.values()]) handler({ type: 'spec_record_updated', projectId: 'p1', ticketId: next.record.id, summary: next.summary }) })
  await settled()
}
const press = (testId: string): void => { ahead += 1_000; fireEvent.click(screen.getByTestId(testId)) }
const note = () => screen.getByTestId('spec-intent-gesture-note')
const agreed = (host: IntentHost): unknown[] => host.calls.filter((call) => call.path === '/tickets/7/record/agree').map((call) => call.body)
const state = (): string | null => screen.getByTestId('spec-panel').getAttribute('data-spec-state')

const reading = { state: 'reading' as const, round: 1, startedAt: '' }
const beingRead = (over: Partial<SpecRecord> = {}, small = false): SpecStanding => intentStanding(intentRecord({ reading, ...over }), { stage: 'checking', small })
const read = (over: Partial<SpecRecord> = {}, version = 'v2', small = false): SpecStanding => intentStanding(intentRecord(over), { version, small })
const mark: ReaderMark = { id: 'M1', about: 'criterion', criterionId: 'C3', text: 'Nothing says what “says why” is.', state: 'open', at: '' }

const saved = (over: Partial<SpecRecord> = {}, standing: Partial<SpecStanding> = {}): SpecStanding => standingOf(specRecord({ ...intentRecord(), state: 'saved', savedAt: '1', criteria: intentRecord().criteria.map((criterion) => ({ ...criterion, accepted: true })), ...over }), standing)
const repository = (id: string, name: string, kind = 'git'): object => ({ id, projectId: 'p1', name, path: `/shop/${name}`, isPrimary: id === 'r1', kind, integrationBranch: null, addedAt: '' })
const shop = (...repositories: object[]): object => ({ id: 'p1', name: 'Shop', slug: 'shop', path: '/shop', added_at: '', repositories })
/** What the host does with the gesture when nothing stands in its way. */
function accepts(conversationId = 'conv-1'): NonNullable<Parameters<typeof intentHost>[1]> {
  return (call, host) => {
    if (call.path !== '/tickets/7/record/agree') return undefined
    const { then } = call.body as { then: 'live' | 'alone' | 'save' }
    host.now = then === 'save' ? saved() : saved({ state: 'building', mode: then, conversationId })
    return { body: { record: host.now.record, summary: host.now.summary, agreed: { at: '', via: 'app', then }, ...(then === 'save' ? {} : { started: { mode: then, conversationId } }) } }
  }
}

describe('the one gesture', () => {
  it('accepts what they have in front and builds it there, with them', async () => {
    const host = await card(read({}, 'v1'), accepts())
    press('spec-intent-build')
    await waitFor(() => expect(state()).toBe('building'))
    expect(host.calls).toEqual([{ method: 'POST', path: '/tickets/7/record/agree', body: { then: 'live', seen: 'v1' } }])
    expect(opened).toEqual([])
  })

  it('takes them to its mission when it was pressed somewhere else', async () => {
    await card(read(), accepts(), null)
    press('spec-intent-build')
    await waitFor(() => expect(opened).toEqual(['conv-1']))
  })

  it('leaves it to build alone, and leaves them where they were', async () => {
    const host = await card(read(), accepts('conv-9'), null)
    press('spec-intent-alone')
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }])
    expect(opened).toEqual([])
  })

  it('only saves it, ready to be built whenever they want', async () => {
    const host = await card(read(), accepts())
    press('spec-intent-save')
    await waitFor(() => expect(state()).toBe('saved'))
    expect(agreed(host)).toEqual([{ then: 'save', seen: 'v2' }])
    expect(screen.getByTestId('spec-panel-build')).toBeInTheDocument()
  })

  it('leaves them at the beginning of what comes in its place, and so does undoing it', async () => {
    const brought = vi.mocked(HTMLElement.prototype.scrollIntoView), beginning = (testId: string): void => {
      const header = screen.getByTestId(testId).closest('header')
      expect(document.activeElement).toBe(header)
      expect(brought.mock.contexts.at(-1)).toBe(header)
    }
    await card(intentStanding(intentRecord()), (call, host) => {
      if (call.path.endsWith('/agree')) host.now = saved({}, { undoable: true })
      if (call.path.endsWith('/undo')) host.now = intentStanding(intentRecord())
      return undefined
    })
    screen.getByTestId('spec-intent-save').focus()
    press('spec-intent-save')
    await waitFor(() => expect(state()).toBe('saved'))
    beginning('spec-panel-title')
    screen.getByTestId('spec-undo-agree').focus()
    press('spec-undo-agree')
    await waitFor(() => expect(state()).toBe('intent'))
    beginning('spec-intent-title')
  })

  it('counts the questions that go with their recommended answer', async () => {
    const host = await card(read({ openQuestions: [separator(), separator({ question: 'What is the file called?' })] }), accepts())
    expect(note()).toHaveTextContent('With the recommended answer to 2 questions')
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toHaveLength(1))
  })

  it('waits for the answer nobody can recommend, and takes them to it', async () => {
    const host = await card(intentStanding(intentRecord({ openQuestions: [separator(), archived()] }), { stage: 'asks' }), accepts())
    const build = screen.getByTestId('spec-intent-build')
    expect(build).toHaveAttribute('aria-disabled', 'true')
    expect(build).toHaveAccessibleDescription('It waits for your answer to one question')
    press('spec-intent-build')
    await settled()
    expect(agreed(host)).toEqual([])
    expect(within(screen.getAllByTestId('spec-intent-question')[1]!).getAllByTestId('spec-intent-option')[0]).toHaveFocus()
  })

  it('says what is missing, and takes them to where it is written', async () => {
    const host = await card(intentStanding(intentRecord({ outcome: '' }), { stage: 'incomplete' }), accepts())
    expect(screen.getByTestId('spec-intent-save')).toHaveAccessibleDescription('It does not say what will be true when it is done.')
    press('spec-intent-save')
    await settled()
    expect(agreed(host)).toEqual([])
    expect(screen.getByTestId('spec-intent-outcome')).toHaveFocus()
  })

  it('is off while Auto Check goes on with all of it by itself', async () => {
    const host = await card(intentStanding(intentRecord({ autoCheck: { state: 'running', pass: 1, maxPasses: 2, startedAt: '', changes: [] } })), accepts())
    for (const button of ['spec-intent-build', 'spec-intent-alone', 'spec-intent-save']) press(button)
    await settled()
    expect(agreed(host)).toEqual([])
    expect(note()).toHaveTextContent('Auto Check is on it: it saves it when it ends')
    press('spec-auto-check-stop')
    await waitFor(() => expect(host.calls.map((call) => call.path)).toEqual(['/tickets/7/record/auto-check/stop']))
  })

  it('only saves in a project with nothing in Git', async () => {
    projects = [shop(repository('r1', 'web', 'folder'))]
    const host = await card(read(), accepts())
    expect(note()).toHaveTextContent('To build it, this project needs a Git repository. Add one in the project’s settings')
    press('spec-intent-build'); press('spec-intent-alone')
    await settled()
    expect(agreed(host)).toEqual([])
    press('spec-intent-save')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'save', seen: 'v2' }]))
  })

  it('does not build a second one with them in the mission that is building another: it can go alone', async () => {
    const host = await card(read(), (call, host) => call.path === '/spec-records' ? undefined : accepts('conv-9')(call, host))
    act(() => { specSummariesStore.apply('p1', summaryOf(specRecord({ id: 5, state: 'building', mode: 'live' }))) })
    await waitFor(() => expect(note()).toHaveTextContent('This mission is building #5: deliver it first, or let this one build alone'))
    press('spec-intent-build')
    await settled()
    expect(agreed(host)).toEqual([])
    press('spec-intent-alone')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }]))
  })
})

describe('pressed while it is being read', () => {
  it('waits, says so, and is done with what was read', async () => {
    const host = await card(beingRead(), accepts())
    const build = screen.getByTestId('spec-intent-build')
    press('spec-intent-build')
    await settled()
    expect(agreed(host)).toEqual([])
    expect(build).toHaveTextContent('As soon as it is read')
    expect(build).toHaveAttribute('aria-pressed', 'true')
    expect(note()).toHaveTextContent('Press again if you think better of it')
    // The agent settles what came up without changing what they agreed to.
    await becomes(host, intentStanding(intentRecord({ reading: { ...reading, state: 'settling' }, marks: [mark] }), { stage: 'checking' }))
    expect(agreed(host)).toEqual([])
    await becomes(host, read({ marks: [{ ...mark, state: 'resolved', settled: { by: 'agent', text: 'It says “There is nothing to export”.', at: '' } }] }, 'v3'))
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v3' }])
  })

  it('is taken back with the same button, and changed for another of the three', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    press('spec-intent-build'); await settled()
    expect(screen.getByTestId('spec-intent-build')).not.toHaveAttribute('aria-pressed')
    expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('Build it now')
    press('spec-intent-build'); await settled()
    press('spec-intent-save'); await settled()
    expect(screen.getByTestId('spec-intent-build')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('spec-intent-save')).toHaveAttribute('aria-pressed', 'true')
    await becomes(host, read())
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'save', seen: 'v2' }]))
  })

  it('is one press when it comes twice at once: the second does not take back the first', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); fireEvent.click(screen.getByTestId('spec-intent-build')); await settled()
    expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('As soon as it is read')
    await becomes(host, read())
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }]))
  })

  it('on the phone, or said in words, is shown here too, and taken back or changed for another', async () => {
    const waits = (then: 'live' | null): SpecStanding => ({ ...beingRead(), kept: then && { then } })
    const host = await card(waits('live'), (call, host) => {
      if (call.path === '/tickets/7/record/undo') host.now = waits(null)
      return accepts()(call, host)
    })
    const undone = (): number => host.calls.filter((call) => call.path === '/tickets/7/record/undo').length
    expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('As soon as it is read')
    expect(note()).toHaveTextContent('Press again if you think better of it')
    press('spec-intent-build')
    await waitFor(() => expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('Build it now'))
    expect(undone()).toBe(1)
    await becomes(host, waits('live'))
    press('spec-intent-save')
    await waitFor(() => expect(screen.getByTestId('spec-intent-save')).toHaveAttribute('aria-pressed', 'true'))
    expect(undone()).toBe(2)
    await becomes(host, read())
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'save', seen: 'v2' }]))
  })

  it('is not done with words they did not have in front: it says so, shows them, and waits for another press', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    const criteria = intentRecord().criteria.map((criterion) => criterion.id === 'C3' ? { ...criterion, text: 'With no customer in the list, Export is off and says “There is nothing to export”.' } : criterion)
    await becomes(host, read({ criteria }))
    expect(agreed(host)).toEqual([])
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    const changed = screen.getAllByTestId('spec-intent-criterion')[2]!
    expect(changed).toHaveAttribute('data-fresh', 'changed')
    expect(within(changed).getByRole('button')).toHaveFocus()
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }]))
  })

  const reworded = (id: string, over: object): Partial<SpecRecord> => ({ criteria: intentRecord().criteria.map((criterion) => criterion.id === id ? { ...criterion, ...over } : criterion) })
  it.each<[what: string, had: Partial<SpecRecord>, says: Partial<SpecRecord>, where: string, marked: string]>([
    ['what it is called', {}, { title: 'Download the customers' }, '[data-part="title"]', 'Changed Before it was called: Export the customers'],
    ['what it will do', {}, { outcome: 'Another thing.' }, '[data-part="outcome"]', `Changed Before it said: ${intentRecord().outcome}`],
    ['the answer that stands', { openQuestions: [separator()] }, { openQuestions: [separator({ options: [{ text: 'Semicolon' }, { text: 'Comma', recommended: true }] })] }, '[data-testid="spec-intent-question"]', 'Before it said: Semicolon'],
    ['how a criterion is shown', {}, reworded('C2', { shown: 'Look at it.' }), '[data-criterion-id="C2"]', 'Changed'],
    ['who judges a criterion', {}, reworded('C3', { kind: 'judgement' }), '[data-criterion-id="C3"]', 'Changed'],
    ['what its last criteria wait for', {}, { completes: 'which columns the file has' }, '[data-part="completes"]', 'New'],
    ['how they will see it', {}, { seeing: 'Open the file.' }, '[data-part="seeing"]', `Changed Before it said: ${intentRecord().seeing}`],
    ['how it looks', { sketch: { hash: 'h1', at: '' } }, { sketch: { hash: 'h2', at: '' } }, '[data-testid="spec-intent-sketch"]', 'Changed'],
    ['where it is built', { repositoryIds: ['r1'] }, { repositoryIds: ['r2'] }, '[data-testid="spec-repositories"] [data-part]', 'Changed Before it said: web'],
    ['something folded', {}, { outOfScope: ['The Excel format (.xlsx).'] }, '[data-testid="spec-intent-fold-outOfScope"]', 'Changed'],
    ['a danger nobody had said', {}, { careful: ['They asked to be forgotten.'] }, '[data-testid="spec-intent-careful"] li', 'New'],
  ])('is not done either when what changed is %s, and it is marked where it is', async (_what, had, says, where, marked) => {
    projects = [shop(repository('r1', 'web'), repository('r2', 'api'))]
    const host = await card(beingRead(had), (call, host) => call.path.endsWith('/sketch') ? { body: { html: '<h1>Customers</h1>', hash: 'h1' } } : accepts()(call, host))
    await settled()
    press('spec-intent-build'); await settled()
    expect(screen.getByTestId('spec-intent-card').querySelector('[data-fresh]')).toBeNull()
    await becomes(host, read({ ...had, ...says }))
    expect(agreed(host)).toEqual([])
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    const place = screen.getByTestId('spec-intent-card').querySelector(where)
    expect(place).toHaveAttribute('data-fresh')
    expect(place).toHaveTextContent(marked)
    expect(place!.contains(document.activeElement)).toBe(true)
  })

  it('says that something was taken out of it when nothing that is left can say it, and takes them to its beginning', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    await becomes(host, read({ criteria: intentRecord().criteria.slice(1) }))
    expect(agreed(host)).toEqual([])
    expect(note()).toHaveTextContent('Something was taken out of it. Read it again before you go on')
    expect(screen.getByTestId('spec-intent-card').querySelector('header')).toHaveFocus()
  })

  it('is done with the repositories they choose while it waits: that change is theirs', async () => {
    projects = [shop(repository('r1', 'web'), repository('r2', 'api'))]
    const host = await card(beingRead({ repositoryIds: ['r1'] }), (call, host) => {
      if (call.path.endsWith('/record/repositories')) host.now = beingRead({ repositoryIds: ['r1', 'r2'] })
      return accepts()(call, host)
    })
    press('spec-intent-build'); await settled()
    fireEvent.click(screen.getByRole('button', { name: 'api' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'api' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByTestId('spec-intent-card').querySelector('[data-fresh]')).toBeNull()
    await becomes(host, read({ repositoryIds: ['r1', 'r2'] }))
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }]))
  })

  it('is not done with a decision they did not have in front either: folded as it is in a small change, it opens', async () => {
    const host = await card(beingRead({}, true), accepts())
    press('spec-intent-build')
    await becomes(host, read({ decisions: intentRecord().decisions.map((decision) => decision.id === 'D2' ? { ...decision, text: 'The file is always named customers.csv.' } : decision) }, 'v2', true))
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    const changed = screen.getAllByTestId('spec-intent-decision').filter((row) => row.dataset.fresh === 'changed')
    expect(changed.map((row) => row.textContent)).toEqual([expect.stringContaining('The file is always named customers.csv.')])
    expect(within(changed[0]!).getAllByRole('button')[0]).toHaveFocus()
    expect(agreed(host)).toEqual([])
  })

  it('gives way to a question that came up, and only that one', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    await becomes(host, intentStanding(intentRecord({ openQuestions: [archived()] }), { stage: 'asks', version: 'v2' }))
    expect(agreed(host)).toEqual([])
    expect(screen.getByTestId('spec-intent-state-words')).toHaveTextContent('One question waits for you')
  })

  it('tells them where they are when it could not go on, and not when they have it in front', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    act(() => see(false))
    await becomes(host, read({ outcome: 'Another thing.' }))
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ category: 'question', projectId: 'p1', title: 'An Intent changed while it was being read', body: 'Export the customers' })
    const looking = { appFocused: true } as Parameters<NonNullable<AttentionEvent['isOnScreen']>>[0]
    expect(told[0]!.isOnScreen!(looking)).toBe(false)
    told[0]!.open!()
    expect(opened).toEqual(['conv-1'])
    act(() => see(true))
    expect(told[0]!.isOnScreen!(looking)).toBe(true)
  })

  it('is left with Specrails when its mission leaves the window, which may close, and the card goes on saying it', async () => {
    const mission: MissionWindowTransfer = { projectId: 'p1', conversationId: 'conv-1', windowLabel: 'mission-1', revision: 1, state: 'detached' }
    let receive: (event: MissionWindowEvent) => void = () => {}
    const bridge = { supported: async () => true, list: async () => [mission], current: async () => mission, listen: async (callback: typeof receive) => { receive = callback; return () => {} } } as Partial<MissionWindowBridge> as MissionWindowBridge
    let takes = false
    const host = intentHost(beingRead(), (call, host) => {
      if (call.path !== '/tickets/7/record/agree') return undefined
      if (!takes) return { status: 502, body: { error: 'specrails_failure', detail: '' } }
      host.now = { ...beingRead(), kept: { then: 'live' } }
      return { body: { record: host.now.record, summary: host.now.summary, kept: { then: 'live' } } }
    })
    render(<MissionWindowsProvider secondary bridge={bridge}><KeptAgreements /><SpecPanel projectId="p1" specId={7} conversationId="conv-1" /></MissionWindowsProvider>)
    await screen.findByTestId('spec-intent-card'); await settled()
    press('spec-intent-build'); await settled()
    expect(agreed(host)).toEqual([])
    const leaves = async (revision: number): Promise<void> => { act(() => receive({ kind: 'attaching', transfer: { ...mission, revision, state: 'attaching' }, registered: true })); await settled() }
    // What Specrails cannot take is not let go of.
    await leaves(2)
    expect([agreed(host).length, agreementStore.read('p1', 7)?.state]).toEqual([1, 'kept'])
    expect(notifyError).not.toHaveBeenCalled()
    takes = true
    await leaves(3)
    expect(agreed(host).at(-1)).toEqual({ then: 'live', seen: 'v1' })
    expect(agreementStore.read('p1', 7)).toBeNull()
    await becomes(host, host.now)
    expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('As soon as it is read')
  })

  it('goes on in a window where its card is not there any more', async () => {
    const host = intentHost(beingRead(), accepts())
    const { rerender } = render(<><KeptAgreements /><SpecPanel projectId="p1" specId={7} conversationId="conv-1" /></>)
    await screen.findByTestId('spec-intent-card')
    press('spec-intent-alone'); await settled()
    rerender(<><KeptAgreements /></>)
    await becomes(host, read())
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }]))
  })
})

describe('what stands in the way of the gesture', () => {
  const refuses = (code: string, more: object = {}, times = 1): NonNullable<Parameters<typeof intentHost>[1]> => {
    let left = times
    return (call, host) => call.path !== '/tickets/7/record/agree' || left-- <= 0 ? accepts()(call, host) : { status: 409, body: { error: code, detail: '', ...more } }
  }

  it('is what the reading left when nobody had read it: it opens, and the same press again goes on without it', async () => {
    const host = await card(intentStanding(intentRecord({ reading: undefined }), { stage: 'unread', version: 'v1' }), (call, host) => {
      const answer = refuses('not-sufficient', { details: ['M1'] }, agreed(host).length === 1 ? 1 : 0)(call, host)
      if (answer?.status === 409) host.now = read({ marks: [mark], readerSeen: {} })
      return answer
    })
    press('spec-intent-build')
    await waitFor(() => expect(note()).toHaveTextContent('Auto Check would still change one thing. Press again to go on with it as it is'))
    expect(screen.getByTestId('spec-mark')).toHaveTextContent('Nothing says what “says why” is.')
    expect(state()).toBe('intent')
    press('spec-intent-build')
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v1' }, { then: 'live', seen: 'v2' }])
  })

  it('is what the reading left while the press waited for it, and nothing is sent until they have seen it', async () => {
    const host = await card(beingRead({ marks: [mark] }), accepts())
    expect(screen.queryByTestId('spec-mark')).toBeNull()
    press('spec-intent-alone')
    await becomes(host, read({ marks: [mark], readerSeen: {} }))
    expect(note()).toHaveTextContent('Auto Check would still change one thing. Press again to go on with it as it is')
    expect([screen.getByTestId('spec-mark').textContent?.includes('Nothing says what “says why” is.'), agreed(host)]).toEqual([true, []])
    press('spec-intent-alone')
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }])
  })

  it('is that in a small change too, where the rest is folded: it opens for it', async () => {
    const host = await card(beingRead({ marks: [mark] }, true), accepts())
    press('spec-intent-build')
    await becomes(host, read({ marks: [mark], readerSeen: {} }, 'v2', true))
    expect(screen.getByTestId('spec-intent-details')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('spec-mark')).toHaveTextContent('Nothing says what “says why” is.')
    expect(screen.getByTestId('spec-intent-fold-check')).toHaveFocus()
  })

  it('is that it had changed a moment before, somewhere else', async () => {
    const host = await card(read({}, 'v1'), (call, host) => {
      const answer = refuses('changed-since', {}, agreed(host).length === 1 ? 1 : 0)(call, host)
      if (answer?.status === 409) host.now = read({ outcome: 'One press downloads the customers.' })
      return answer
    })
    press('spec-intent-save')
    await waitFor(() => expect(note()).toHaveTextContent('It has just changed. Read it again before you go on'))
    expect(screen.getByTestId('spec-intent-outcome')).toHaveValue('One press downloads the customers.')
    press('spec-intent-save')
    await waitFor(() => expect(state()).toBe('saved'))
    expect(agreed(host)).toEqual([{ then: 'save', seen: 'v1' }, { then: 'save', seen: 'v2' }])
  })

  it('is a reading that had begun: it waits for it', async () => {
    let busy = true
    const host = await card(read({}, 'v1'), (call, host) => {
      if (call.path !== '/tickets/7/record/agree' || !busy) return accepts()(call, host)
      busy = false
      host.now = beingRead()
      return { status: 409, body: { error: 'auto-checking', detail: '' } }
    })
    press('spec-intent-build')
    await waitFor(() => expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('As soon as it is read'))
    await becomes(host, read())
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v1' }, { then: 'live', seen: 'v2' }])
  })

  it('is told when Specrails itself fails, and it stays as it was', async () => {
    const host = await card(read(), (call) => call.path === '/tickets/7/record/agree' ? { status: 502, body: { error: 'specrails_failure', detail: 'The Intent could not be read.' } } : undefined)
    press('spec-intent-build')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Specrails itself failed. Nothing you did caused it.', expect.objectContaining({ detail: 'The Intent could not be read.' })))
    await settled()
    expect(agreed(host)).toHaveLength(1)
    expect(screen.getByTestId('spec-intent-build')).not.toHaveAttribute('aria-disabled')
  })

  const COMMANDS = [{ hash: 'c1', kind: 'proof' as const, spec: 7, criterionId: 'C1', line: 'npm test -- export', from: { computer: 'Studio' } }]
  /** The host asks what has to be decided until it is told that it was. */
  const asks = (needs: object, commands: object[] = []): NonNullable<Parameters<typeof intentHost>[1]> => (call, host) => {
    if (call.method === 'GET' && call.path === '/tickets/7/build/commands') return { body: { commands } }
    if (call.path === '/tickets/7/build/commands/accept') return { body: { commands: [] } }
    if (call.path === '/tickets/7/record/agree' && !(call.body as { decided?: true }).decided) return { status: 409, body: { error: 'to-decide', detail: '', needs } }
    return accepts()(call, host)
  }

  it.each([
    ['accepted', 'commands-accept', ['/tickets/7/record/agree', '/tickets/7/build/commands/accept', '/tickets/7/record/agree']],
    ['left out', 'commands-without', ['/tickets/7/record/agree', '/tickets/7/record/agree']],
  ])('is commands written elsewhere: they read them, and it starts with them %s', async (_how, button, paths) => {
    const host = await card(read(), asks({ commands: COMMANDS }, COMMANDS))
    press('spec-intent-build')
    const dialog = await screen.findByTestId('commands-dialog')
    expect(within(dialog).getByText('npm test -- export')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByTestId(button))
    await waitFor(() => expect(state()).toBe('building'))
    expect(host.calls.map((call) => call.path)).toEqual(paths)
    expect(agreed(host).at(-1)).toEqual({ then: 'live', seen: 'v2', decided: true })
  })

  it('is that no rail is free: the dialog that launches it says how many work, and launching waits for one', async () => {
    const host = await card(read(), asks({ place: { running: 2, most: 2 } }))
    press('spec-intent-alone')
    const dialog = await screen.findByTestId('spec-launch-dialog')
    expect(within(dialog).getByTestId('spec-launch-place')).toHaveTextContent('Every rail is busy (2 of 2). It will start when one is free')
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }, { then: 'alone', seen: 'v2', decided: true }])
  })

  it.each([
    [{ limit: 'The project has spent its limit of today.' }, 'A spending limit is used up'],
    [{ repositories: ['app', 'site'] }, 'That could not be done'],
  ])('is something settled outside of the card, and it is told where', async (needs, words) => {
    const host = await card(read(), asks(needs))
    press('spec-intent-build')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(words, expect.anything()))
    await settled()
    expect(agreed(host)).toHaveLength(1)
    expect(state()).toBe('intent')
    expect(screen.queryByTestId('spec-launch-dialog')).not.toBeInTheDocument()
  })
})

describe('the limits, before it goes', () => {
  it('are set in the dialog that launches it, which agrees to what they had in front', async () => {
    const host = await card(read(), (call, host) => call.method === 'GET' && call.path === '/spec-rules' ? { body: { rules: host.now.rules, changed: [], defaults: {} } } : accepts('conv-9')(call, host))
    press('spec-intent-limits')
    const dialog = await screen.findByTestId('spec-launch-dialog')
    fireEvent.change(within(dialog).getByTestId('spec-rule-minutes'), { target: { value: '30' } })
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(state()).toBe('building'))
    expect(host.calls).toEqual([
      { method: 'PUT', path: '/tickets/7/record/rules/budget', body: { value: { minutes: 30, spendUsd: null } } },
      { method: 'POST', path: '/tickets/7/record/agree', body: { then: 'alone', seen: 'v2', decided: true } },
    ])
  })

  it('do not launch an Intent that changed under the dialog', async () => {
    const host = await card(read(), accepts())
    press('spec-intent-limits')
    const dialog = await screen.findByTestId('spec-launch-dialog')
    await becomes(host, read({ outcome: 'Another thing.' }, 'v3'))
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(screen.queryByTestId('spec-launch-dialog')).not.toBeInTheDocument())
    expect(agreed(host)).toEqual([])
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
  })
})

describe('what they were writing when they pressed', () => {
  const open = [archived({ question: 'Who can export?', options: undefined })]
  /** The host writes the answer, and `meanwhile` somebody else writes something too. */
  const writes = (meanwhile: Partial<SpecRecord> = {}): NonNullable<Parameters<typeof intentHost>[1]> => (call, host) => {
    if (!call.path.endsWith('/intent/item')) return accepts()(call, host)
    host.now = read({ criteria: [...intentRecord().criteria, { id: 'C5', text: 'Only the owner sees Export.', kind: 'checkable', accepted: true, proposedBy: 'agent' }], openQuestions: [{ ...separator(), answer: (call.body as { answer: string }).answer, settledBy: 'person', wrote: [{ id: 'C5', text: 'Only the owner sees Export.' }] }], ...meanwhile })
    return undefined
  }
  const pressWhileWriting = (): void => {
    fireEvent.click(screen.getByTestId('spec-intent-other'))
    const field = screen.getByTestId('spec-intent-answer')
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'Tabs' } })
    act(() => field.blur())
    press('spec-intent-build')
  }

  it('is part of what they agree to: it is written first, and then it goes', async () => {
    const host = await card(read({ openQuestions: [separator()] }, 'v1'), writes())
    pressWhileWriting()
    await waitFor(() => expect(state()).toBe('building'))
    expect(host.calls.map((call) => call.body)).toEqual([{ question: 0, asked: 'What separates the columns?', answer: 'Tabs' }, { then: 'live', seen: 'v2' }])
  })

  it('does not take with it what somebody else wrote meanwhile', async () => {
    const host = await card(read({ openQuestions: [separator()] }, 'v1'), writes({ outcome: 'Another thing.' }))
    pressWhileWriting()
    await waitFor(() => expect(note()).toHaveTextContent('It has just changed. Read it again before you go on'))
    expect(agreed(host)).toEqual([])
  })

  it('is written where its question is now', async () => {
    const host = await card(intentStanding(intentRecord({ openQuestions: open }), { stage: 'asks' }), (call, host) => {
      if (!call.path.endsWith('/intent/item') || (call.body as { question: number }).question === 1) return undefined
      host.now = intentStanding(intentRecord({ openQuestions: [archived(), ...open] }), { stage: 'asks', version: 'v2' })
      return { status: 409, body: { error: 'changed-since', detail: '' } }
    })
    const field = screen.getByTestId('spec-intent-answer')
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'The owner' } })
    act(() => field.blur())
    await waitFor(() => expect(host.calls.map((call) => call.body)).toEqual([{ question: 0, asked: 'Who can export?', answer: 'The owner' }, { question: 1, asked: 'Who can export?', answer: 'The owner' }]))
    expect(screen.queryByTestId('spec-intent-unplaced')).not.toBeInTheDocument()
  })

  it.each([
    ['sent to the agent', 'spec-intent-unplaced-send', [{ text: 'Who can export?\nThe owner' }]],
    ['thrown away', 'spec-intent-unplaced-drop', []],
  ])('is still theirs when its question has gone, to be %s', async (_how, button, asked) => {
    const host = await card(intentStanding(intentRecord({ openQuestions: open }), { stage: 'asks' }), (call, host) => {
      if (!call.path.endsWith('/intent/item')) return undefined
      host.now = read()
      return { status: 409, body: { error: 'changed-since', detail: '' } }
    })
    const field = screen.getByTestId('spec-intent-answer')
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'The owner' } })
    act(() => field.blur())
    const words = await screen.findByTestId('spec-intent-unplaced')
    expect(words).toHaveTextContent('You wrote this, and what it was about has goneWho can export?The owner')
    fireEvent.click(within(words).getByTestId(button))
    await waitFor(() => expect(screen.queryByTestId('spec-intent-unplaced')).not.toBeInTheDocument())
    expect(host.calls.filter((call) => call.path.endsWith('/ask-agent')).map((call) => call.body)).toEqual(asked)
  })
})

describe('once they have agreed', () => {
  it('says that it is saved and why it could not start, with the way to start it', async () => {
    await card(read(), (call, host) => {
      if (call.path !== '/tickets/7/record/agree') return undefined
      const notStarted = { mode: 'live' as const, reason: 'The branch main could not be read.', at: '' }
      host.now = saved({ notStarted }, { undoable: true })
      return { body: { record: host.now.record, summary: host.now.summary, agreed: { at: '', via: 'app', then: 'live' }, notStarted } }
    })
    press('spec-intent-build')
    expect(await screen.findByTestId('spec-not-started')).toHaveTextContent('It is saved, but it could not start: The branch main could not be read.')
    expect(screen.getByTestId('spec-build-live')).toBeInTheDocument()
  })

  it('says why it could not start in their words, when the app has them', async () => {
    intentHost(saved({ notStarted: { mode: 'live', reason: 'It has no commits.', code: 'repository_has_no_commits', at: '' } }))
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    expect(await screen.findByTestId('spec-not-started')).toHaveTextContent('could not start: This project’s repository has no commits yet. Make the first one, and build it again.')
  })

  it('says where it is, when something had been written while it was starting', async () => {
    intentHost(saved({}, { undoable: true }), (call, host) => {
      if (call.path !== '/tickets/7/record/undo') return undefined
      host.now = read()
      return { body: { record: host.now.record, summary: host.now.summary, keptIn: ['spec/7-export-set-aside'] } }
    })
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    fireEvent.click(await screen.findByTestId('spec-undo-agree'))
    await waitFor(() => expect(toastInfo).toHaveBeenCalledWith('Something had already been written while it was starting', expect.objectContaining({ description: 'It is kept in spec/7-export-set-aside.' })))
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('can be undone while nothing is built, and it is an Intent again', async () => {
    const host = intentHost(saved({}, { undoable: true }), (call, host) => { if (call.path === '/tickets/7/record/undo') host.now = read() })
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    fireEvent.click(await screen.findByTestId('spec-undo-agree'))
    await waitFor(() => expect(state()).toBe('intent'))
    expect(host.calls).toEqual([{ method: 'POST', path: '/tickets/7/record/undo', body: {} }])
  })

  it('says it is late once the agent has begun, and what they can do', async () => {
    intentHost(saved({ state: 'building', mode: 'live' }, { undoable: true }), (call, host) => {
      if (call.path !== '/tickets/7/record/undo') return undefined
      host.now = saved({ state: 'building', mode: 'live' })
      return { status: 409, body: { error: 'being-built', detail: 'It is being built.' } }
    })
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    fireEvent.click(await screen.findByTestId('spec-undo-agree'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That could not be done', expect.objectContaining({ detail: 'It is already being built. Stop the build, or ask for the change in the conversation.' })))
    await waitFor(() => expect(screen.queryByTestId('spec-undo-agree')).not.toBeInTheDocument())
  })

  it('says in which words they agreed, when it was talking', async () => {
    intentHost(saved({ agreed: { at: '', via: 'words', then: 'save', said: { text: 'yes, save it', at: '' } } }))
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    expect(await screen.findByTestId('spec-agreed-words')).toHaveTextContent('You said: “yes, save it”')
  })
})
