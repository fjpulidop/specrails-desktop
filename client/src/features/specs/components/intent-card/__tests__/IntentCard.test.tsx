import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))

import { cloudStore } from '../../../../cloud-profiles/lib/cloud-store'
import { agreementStore } from '../../../lib/agreement-store'
import { cardDrafts } from '../../../lib/card-drafts'
import { specChainsStore } from '../../../lib/spec-chains-store'
import { specStandingStore } from '../../../lib/spec-standing-store'
import type { ReaderMark, RestOfPlan, SpecStanding } from '../../../lib/spec-record'
import { SpecPanel } from '../../spec-panel/SpecPanel'
import { resetFreshParts } from '../use-fresh-parts'
import { archived, clock, eyes, intentHost, intentRecord, intentStanding, separator } from './intent-fixtures'

let see: ReturnType<typeof eyes>, time: ReturnType<typeof clock>
beforeEach(() => {
  specStandingStore.reset(); specChainsStore.reset(); agreementStore.reset(); cardDrafts.reset(); cloudStore.reset(); resetFreshParts()
  notifyError.mockReset(); localStorage.clear()
  see = eyes(); time = clock()
})
afterEach(() => time.reset())
/** Each press is one of its own, and not the second half of the one before. */
const press = (button: HTMLElement): void => { time.pass(1_000); fireEvent.click(button) }

/** The card in the panel of its mission. */
async function card(initial: SpecStanding, answer?: Parameters<typeof intentHost>[1], over: { turnRunning?: boolean; heading?: boolean } = {}) {
  const host = intentHost(initial, answer)
  render(<SpecPanel projectId="p1" specId={initial.record.id} conversationId="conv-1" {...over} />)
  await screen.findByTestId('spec-intent-card')
  return host
}
/** The agent, or another window, changed it. */
const becomes = async (host: { now: SpecStanding }, next: SpecStanding): Promise<void> => { host.now = next; await act(() => specStandingStore.refresh('p1', next.record.id)) }
const texts = (testId: string): Array<string | undefined> => screen.queryAllByTestId(testId).map((item) => item.textContent?.replace(/\s+/g, ' '))
const line = (testId: string, position = 0) => within(screen.getAllByTestId(testId)[position]!)
const open = (testId: string, position = 0): void => { fireEvent.click(line(testId, position).getAllByRole('button')[0]!) }
/** Writes in a field and leaves it. */
const type = (field: HTMLElement, text: string): void => { act(() => field.focus()); fireEvent.change(field, { target: { value: text } }); act(() => field.blur()) }
const items = (calls: Array<{ path: string; body: unknown }>): unknown[] => calls.filter((call) => call.path === '/tickets/7/record/intent/item').map((call) => call.body)
const mark = (over: Partial<ReaderMark> = {}): ReaderMark => ({ id: 'M1', about: 'criterion', criterionId: 'C3', text: 'Nothing says what “says why” is.', suggestion: 'With no customer in the list, Export is off and says “There is nothing to export”.', state: 'open', at: '', ...over })

describe('what the card of an Intent says', () => {
  it('is what it will do, what only they can decide, what will be true, and what was decided for them; the rest waits until it is opened', async () => {
    await card(intentStanding(intentRecord({ openQuestions: [separator(), { question: 'Where does the code go?', delegated: true }] })))
    expect(screen.getByTestId('spec-intent-outcome')).toHaveValue(intentRecord().outcome)
    expect(texts('spec-intent-option')).toEqual(['Semicolon Recommended', 'CommaCareful: whoever opens it in Spanish will see it all in one column.'])
    // With the recommended answer, one criterion more: it is part of what they agree to, and it is right under its question.
    expect(texts('spec-intent-criterion')).toEqual(['The file opens in columns in a spreadsheet in Spanish.', ...intentRecord().criteria.map((criterion) => criterion.text)])
    expect(line('spec-intent-question').getAllByTestId('spec-intent-criterion')).toHaveLength(1)
    expect(texts('spec-intent-decision')).toEqual(['The button goes at the top, beside the search.', 'The file is named with the day: customers-2026-12-18.csv.'])
    expect(texts('spec-intent-left')).toEqual(['Where does the code go? I will decide it as I build'])
    expect(screen.getByTestId('spec-intent-seeing')).toHaveTextContent('How you will see it: Open Customers')
    expect(texts('spec-intent-folds')).toEqual(['ProblemWhat I leave outWhat has to be respectedWhat I foundHistory'])
    for (const closed of [intentRecord().problem, 'Orders has its own there', 'src/customers/CustomerList.tsx']) expect(screen.queryByText(closed, { exact: false })).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-intent-fold-problem'))
    expect(screen.getByTestId('spec-intent-problem')).toHaveValue(intentRecord().problem)
    // One is open at a time: opening another closes it.
    fireEvent.click(screen.getByTestId('spec-intent-fold-found'))
    expect(screen.queryByTestId('spec-intent-problem')).not.toBeInTheDocument()
    expect(screen.getByTestId('spec-found')).toHaveTextContent('src/customers/CustomerList.tsx · CustomerList the list, its filter and its search')
    expect(screen.getByTestId('spec-intent-fold-found')).toHaveAttribute('aria-expanded', 'true')
  })

  const reading = (state: 'reading' | 'settling' | 'failed', over = {}) => ({ state, round: 1, startedAt: '', ...over })
  it.each([
    ['nobody has read it', intentStanding(intentRecord({ reading: undefined }), { stage: 'unread' }), 'Auto Check has not read it yet. That is done first', null],
    ['it changed since it was read', intentStanding(intentRecord({ readerSeen: {} }), { stage: 'unread' }), 'It has changed since Auto Check read it. What changed is read first', null],
    ['it is being read', intentStanding(intentRecord({ reading: reading('reading') }), { stage: 'checking' }), 'Auto Check is reading it with fresh eyes', null],
    ['the agent settles what came up', intentStanding(intentRecord({ reading: reading('settling') }), { stage: 'checking' }), 'Auto Check: the agent is settling what came up', null],
    ['the agent writes in what they have chosen', intentStanding(intentRecord({ reading: reading('settling', { theirs: true }) }), { stage: 'checking' }), 'The agent is writing in what your choice changes', null],
    ['it is ready', intentStanding(intentRecord()), 'Ready. Auto Check has read it', null],
    ['something waits for them', intentStanding(intentRecord({ openQuestions: [archived(), separator()] }), { stage: 'asks' }), 'One question waits for you', null],
    ['it could not be read', intentStanding(intentRecord({ reading: reading('failed', { detail: 'The model did not answer.' }) }), { stage: 'failed' }), 'Auto Check could not read it', 'spec-intent-check'],
    ['something is missing', intentStanding(intentRecord({ outcome: '' }), { stage: 'incomplete' }), 'It is not complete yet', null],
    ['Auto Check goes on by itself', intentStanding(intentRecord({ autoCheck: { state: 'running', pass: 1, maxPasses: 2, startedAt: '', changes: [] } })), 'Auto Check · pass 1 of 2', 'spec-auto-check-stop'],
  ])('says in one line where it stands when %s, and what can be done about it', async (_when, standing, words, action) => {
    await card(standing)
    expect(screen.getByTestId('spec-intent-state-words')).toHaveTextContent(words)
    // A screen reader hears it change.
    expect(screen.getByTestId('spec-intent-state-words')).toHaveAttribute('role', 'status')
    for (const button of ['spec-auto-check', 'spec-intent-check', 'spec-auto-check-stop']) expect(screen.queryAllByTestId(button)).toHaveLength(button === action ? 1 : 0)
  })

  it('says why it could not be read, and reads it again when they ask', async () => {
    const { calls } = await card(intentStanding(intentRecord({ reading: { state: 'failed', round: 1, startedAt: '', detail: 'The model did not answer.' } }), { stage: 'failed' }))
    // Whoever failed says it in a language of its own: it is there for whoever looks for it.
    expect(screen.getByTestId('spec-intent-failed-why')).toHaveTextContent(/^Nothing you did caused it\.$/)
    expect(screen.getByTestId('spec-intent-failed-why')).toHaveAttribute('title', 'The model did not answer.')
    fireEvent.click(screen.getByTestId('spec-intent-check'))
    await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/tickets/7/record/check', body: {} }]))
  })

  it.each([
    ['quota', 'The provider’s usage limit is used up.'], ['network', 'There is no connection to the provider.'], ['provider', 'The provider’s service is not working.'], ['signin', 'The provider asks you to sign in.'],
  ] as const)('says in their words why it could not be read when that passes (%s)', async (why, words) => {
    await card(intentStanding(intentRecord({ reading: { state: 'failed', round: 1, startedAt: '', detail: 'API Error', why } }), { stage: 'failed' }))
    expect(screen.getByTestId('spec-intent-failed-why')).toHaveTextContent(new RegExp(`^Nothing you did caused it\\. ${words.replace('.', '\\.')}$`))
  })

  it('says that nobody looked at the project to write it', async () => {
    await card(intentStanding(intentRecord({ found: undefined }), { looked: false }))
    expect(screen.getByTestId('spec-intent-state')).toHaveTextContent('Nobody looked at the project to write this')
    expect(screen.queryByTestId('spec-intent-fold-found')).not.toBeInTheDocument()
  })

  it('is only that the agent looks at the project, until there is something to read', async () => {
    await card(intentStanding(intentRecord({ title: '', problem: '', outcome: '', criteria: [], decisions: [], found: undefined, reading: undefined }), { stage: 'incomplete' }), undefined, { turnRunning: true })
    expect(screen.getByTestId('spec-intent-state-words')).toHaveTextContent('Looking at the project')
    expect(screen.queryByTestId('spec-intent-gesture')).not.toBeInTheDocument()
    expect(screen.queryByTestId('spec-intent-outcome')).not.toBeInTheDocument()
  })

  it('of a small change is shorter, and they can ask for the whole of it', async () => {
    const { calls } = await card(intentStanding(intentRecord({ openQuestions: [separator()] }), { small: true }))
    expect(screen.getByTestId('spec-intent-state-words')).toHaveTextContent('Ready. Auto Check has read it · Small change')
    expect(screen.getAllByTestId('spec-intent-criterion')).toHaveLength(5)
    // What is theirs to decide is never folded, and what was decided for them is told.
    expect(screen.getAllByTestId('spec-intent-question')).toHaveLength(1)
    expect(screen.queryByTestId('spec-intent-decisions')).not.toBeInTheDocument()
    expect(texts('spec-intent-details')).toEqual(['Details · 2 decisions of mine'])
    fireEvent.click(screen.getByTestId('spec-intent-details'))
    expect(screen.getByTestId('spec-intent-decisions')).toBeInTheDocument()
    expect(screen.getByTestId('spec-intent-folds')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-intent-small'))
    await waitFor(() => expect(items(calls)).toEqual([{ small: false }]))
  })

  it('brings what they open above its foot, with what opened it', async () => {
    const brought = vi.mocked(HTMLElement.prototype.scrollIntoView), last = (): unknown => brought.mock.contexts.at(-1)
    await card(intentStanding(intentRecord({ openQuestions: [separator()] }), { small: true }))
    brought.mockClear()
    open('spec-intent-criterion', 2)
    expect([last(), brought.mock.lastCall]).toEqual([screen.getAllByTestId('spec-intent-criterion')[2], [{ block: 'nearest', behavior: 'instant' }]])
    fireEvent.click(screen.getByTestId('spec-intent-details'))
    expect(last()).toContainElement(screen.getByTestId('spec-intent-decisions'))
    fireEvent.click(screen.getByTestId('spec-intent-fold-problem'))
    expect(last()).toBe(screen.getByTestId('spec-intent-folds'))
    // Closing moves nothing.
    brought.mockClear()
    fireEvent.click(screen.getByTestId('spec-intent-fold-problem'))
    open('spec-intent-criterion', 2)
    expect(brought).not.toHaveBeenCalled()
  })

  it('can go back to being a small change when it was them who said otherwise', async () => {
    const { calls } = await card(intentStanding(intentRecord({ small: { on: false, by: 'person' } })))
    fireEvent.click(screen.getByText('Treat it as a small change'))
    await waitFor(() => expect(items(calls)).toEqual([{ small: true }]))
  })

  it.each([
    ['one that was left to the agent counts too', { openQuestions: [{ question: 'Where does the code go?', delegated: true }] }, 'Details · 3 decisions of mine'],
    ['one that they asked for is not of the agent', { decisions: intentRecord().decisions.slice(0, 1).map((decision) => ({ ...decision, by: 'person' as const, turned: { text: 'At the top.', reason: '', at: '' } })) }, 'Details'],
    ['none', { decisions: [] }, 'Details'],
  ])('says of a small change how many decisions the agent has taken: %s', async (_which, over, words) => {
    await card(intentStanding(intentRecord(over), { small: true }))
    expect(texts('spec-intent-details')).toEqual([words])
  })

  it('has its drawing right under what it will do, before anything else', async () => {
    await card(intentStanding(intentRecord({ openQuestions: [separator()], sketch: { hash: 'h1', at: '', note: 'The button beside the search' } })), (call) => call.path === '/tickets/7/record/sketch' ? { body: { html: '<h1>Customers</h1>', hash: 'h1' } } : undefined)
    const sketch = await screen.findByTestId('spec-intent-sketch'), follows = (one: HTMLElement, other: HTMLElement): boolean => (one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    expect([follows(screen.getByTestId('spec-intent-outcome'), sketch), follows(sketch, screen.getByTestId('spec-intent-question'))]).toEqual([true, true])
  })

  it('says what is left for after it, and how far their folder is from where a build starts', async () => {
    const base = [{ repositoryId: 'r1', ref: 'origin/main', behind: 3 }, { repositoryId: 'r2', ref: 'origin/main', behind: 0, ahead: 1 }]
    await card(intentStanding(intentRecord({ later: ['The Excel format (.xlsx).', 'The orders.'], found: { ...intentRecord().found!, base } })))
    expect(line('spec-intent-later').getAllByRole('listitem').map((item) => item.textContent)).toEqual(['The Excel format (.xlsx).', 'The orders.'])
    expect(screen.getByTestId('spec-intent-base')).toHaveTextContent('3 commits')
    expect(screen.getByTestId('spec-intent-base').children).toHaveLength(2)
  })

  describe('has what comes after it defined too', () => {
    const LATER = ['The Excel format (.xlsx).', 'The orders.']
    const stands = (rest?: RestOfPlan, later: string[] = LATER): SpecStanding => { const standing = intentStanding(intentRecord({ later })); return { ...standing, summary: { ...standing.summary, ...(rest ? { rest } : {}) } } }
    const asked = (calls: Array<{ path: string; body: unknown }>) => calls.filter((call) => call.path === '/tickets/7/record/define-later').map((call) => call.body)

    it('in one press, with its lines as what they ask for, and their yes can be given meanwhile', async () => {
      const host = await card(stands({ state: 'offered' }), (call, now) => { if (call.path.endsWith('/define-later')) now.now = stands({ state: 'writing' }) })
      expect(line('spec-intent-rest').getByRole('status')).toBeEmptyDOMElement()
      press(screen.getByTestId('spec-intent-define-later'))
      await waitFor(() => expect(screen.getByTestId('spec-intent-rest')).toHaveTextContent('Being written, as the next steps of the plan. What is here can be agreed to meanwhile.'))
      expect(asked(host.calls)).toEqual([{ text: 'Define this too:\n1. The Excel format (.xlsx).\n2. The orders.', language: 'en' }])
      expect(screen.queryByTestId('spec-intent-define-later')).not.toBeInTheDocument()
      expect(line('spec-intent-later').getAllByRole('listitem')).toHaveLength(2)
      expect(screen.getByTestId('spec-intent-build')).toBeEnabled()
    })
    it('saying the one thing there is in the same line', async () => {
      const host = await card(stands({ state: 'offered' }, [LATER[1]!]))
      press(screen.getByTestId('spec-intent-define-later'))
      await waitFor(() => expect(asked(host.calls)).toEqual([{ text: 'Define this too: The orders.', language: 'en' }]))
    })
    it.each([
      ['its limit is used up', 'quota', 'It could not be written.'], ['there is no network', 'network', 'It could not be written.'],
      ['they stopped its agent', 'stopped', 'It was not written: its agent was stopped.'], ['its agent did not do it', 'unfinished', 'Not all of it is written. What its agent says is in the conversation.'],
    ] as const)('and when %s it says so, and can be asked for again', async (_when, why, words) => {
      await card(stands({ state: 'failed', why }))
      expect(line('spec-intent-rest').getByRole('status')).toHaveTextContent(words)
      if (why === 'quota' || why === 'network') expect(line('spec-intent-rest').getByRole('status').textContent!.length).toBeGreaterThan(words.length + 5)
      expect(screen.getByTestId('spec-intent-define-later')).toBeEnabled()
    })
    it('only while somebody can be asked for it', async () => {
      await card(stands())
      expect(screen.getByTestId('spec-intent-later')).toBeInTheDocument()
      expect(screen.queryByTestId('spec-intent-rest')).not.toBeInTheDocument()
    })
  })

  it('says that a criterion was reworded after it was read inside its line, and not in front of them', async () => {
    await card(intentStanding(intentRecord({ reading: { state: 'done', round: 2, startedAt: '', after: { criteria: ['C2'] } } })))
    expect(screen.getByTestId('spec-intent-criteria')).not.toHaveTextContent('Reworded after the last reading')
    open('spec-intent-criterion', 1)
    expect(screen.getAllByTestId('spec-intent-criterion')[1]).toHaveTextContent('Reworded after the last reading')
  })

  it('shows the sketch closed in a frame that runs nothing, and large when they open it', async () => {
    await card(intentStanding(intentRecord({ sketch: { hash: 'h1', at: '', note: 'The button beside the search' } })), (call) => call.path === '/tickets/7/record/sketch' ? { body: { html: '<h1>Customers</h1><script>steal()</script>', hash: 'h1' } } : undefined)
    const small = within(await screen.findByTestId('spec-intent-sketch')).getByTitle('The button beside the search')
    expect(small).toHaveAttribute('sandbox', '')
    expect(small).toHaveAttribute('srcdoc', expect.stringContaining('Customers'))
    // It is somebody else's page: nothing of it is in the app's own.
    expect(screen.queryByRole('heading', { name: 'Customers' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'The button beside the search. See it larger' }))
    expect(within(await screen.findByTestId('spec-intent-sketch-large')).getByTitle('The button beside the search')).toHaveAttribute('sandbox', '')
  })

  it('closes the large sketch with Escape after they press in it, and leaves the keyboard in it when they came with it', async () => {
    await card(intentStanding(intentRecord({ sketch: { hash: 'h1', at: '', note: 'The button beside the search' } })), (call) => call.path === '/tickets/7/record/sketch' ? { body: { html: '<h1>Customers</h1>', hash: 'h1' } } : undefined)
    const enlarge = async (): Promise<HTMLElement> => { press(await screen.findByTestId('spec-intent-sketch-open')); return screen.findByTestId('spec-intent-sketch-large') }
    /** The page has the keyboard: the window it is in does not. */
    const enter = async (page: HTMLElement): Promise<void> => { page.focus(); expect(page).toHaveFocus(); fireEvent.blur(window); await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 5) })) }
    const large = await enlarge(), page = within(large).getByTitle('The button beside the search')
    await enter(page)
    expect(large).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('spec-intent-sketch-large')).not.toBeInTheDocument())

    const again = within(await enlarge()).getByTitle('The button beside the search')
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
    await enter(again)
    expect(again).toHaveFocus()
  })

  it('never folds how it will look: a small change shows its sketch too', async () => {
    const drawn = { sketch: { hash: 'h1', at: '', note: 'Where the notice goes' } }
    await card(intentStanding(intentRecord(drawn), { small: true }), (call) => call.path === '/tickets/7/record/sketch' ? { body: { html: '<h1>Customers</h1>', hash: 'h1' } } : undefined)
    expect(within(await screen.findByTestId('spec-intent-sketch')).getByTitle('Where the notice goes')).toBeInTheDocument()
    expect(screen.queryByTestId('spec-intent-seeing')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-intent-details'))
    expect(screen.getByTestId('spec-intent-seeing')).toBeInTheDocument()
    expect(screen.getAllByTestId('spec-intent-sketch')).toHaveLength(1)
  })

  it('says of a step of a plan what its last criteria wait for', async () => {
    await card(intentStanding(intentRecord({ completes: 'which columns the file has, once step 1 is built' })))
    expect(screen.getByTestId('spec-intent-completes')).toHaveTextContent('Its last criteria are written later: which columns the file has, once step 1 is built')
  })

  it('is only read while another computer has it', async () => {
    cloudStore.apply({ enabled: true, session: 'in', builds: [{ projectId: 'p1', item: { spec: 7 }, computer: { id: 'd2', name: 'Studio', here: false, lastSeenAt: new Date().toISOString() } }] })
    await card(intentStanding(intentRecord({ openQuestions: [separator(), archived()], marks: [mark()], readerSeen: {} })))
    expect(screen.getByText(intentRecord().outcome)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-intent-fold-check'))
    for (const control of ['spec-intent-gesture', 'spec-intent-option', 'spec-intent-delegate', 'spec-intent-add', 'spec-mark-apply', 'spec-mark-dismiss', 'spec-mark-ask', 'spec-intent-title']) expect(screen.queryByTestId(control)).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('built-elsewhere-note')).toBeInTheDocument()
  })
})

describe('what they decide on it', () => {
  it('is one of the options, taken back with the same press', async () => {
    const { calls } = await card(intentStanding(intentRecord({ openQuestions: [separator()] })), (call, host) => {
      const option = (call.body as { option?: number }).option
      if (call.path.endsWith('/intent/item')) host.now = intentStanding(intentRecord({ openQuestions: [separator(option === undefined ? {} : { answer: 'Comma', settledBy: 'person' })] }), { version: `v${host.calls.length + 2}` })
    })
    const [semicolon, comma] = screen.getAllByTestId('spec-intent-option')
    // Until they say otherwise the recommended one is taken, and it says so.
    expect(semicolon).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(comma!)
    await waitFor(() => expect(screen.getAllByTestId('spec-intent-option')[1]).toHaveAttribute('aria-pressed', 'true'))
    expect(semicolon).toHaveAttribute('aria-pressed', 'false')
    // What it may collide with is said once more, above the gesture.
    expect(screen.getByTestId('spec-intent-careful')).toHaveTextContent('Careful: whoever opens it in Spanish will see it all in one column.')
    press(comma!)
    await waitFor(() => expect(items(calls)).toEqual([{ question: 0, asked: 'What separates the columns?', option: 1, chosen: 'Comma' }, { question: 0, asked: 'What separates the columns?', open: true }]))
    await waitFor(() => expect(screen.queryByTestId('spec-intent-careful')).not.toBeInTheDocument())
  })

  it('changes all that it touches, under the question: what comes, what is said otherwise and what goes', async () => {
    const [c1, c2, c3, c4] = intentRecord().criteria, [d1, d2] = intentRecord().decisions
    const question = {
      question: 'Is the button on the screen?', options: [
        { text: 'Yes', recommended: true as const, criteria: [{ id: 'C3', text: 'With no customer, Export is off.' }] },
        { text: 'No, it is sent every Monday', drop: ['C3', 'D1'], outcome: 'Every Monday the file arrives by email.', criteria: [{ text: 'On Monday at 9:00 there is one email.' }] },
      ],
    }
    const chosen = intentRecord({
      outcome: 'Every Monday the file arrives by email.', criteria: [c1!, c2!, c4!, { id: 'C5', text: 'On Monday at 9:00 there is one email.', kind: 'checkable', accepted: false, proposedBy: 'agent' }], decisions: [d2!],
      openQuestions: [{ ...question, answer: 'No, it is sent every Monday', settledBy: 'person', wrote: [{ id: 'C5', text: 'On Monday at 9:00 there is one email.' }], took: { criteria: [{ was: c3! }], decisions: [{ was: d1! }], outcome: { was: intentRecord().outcome, is: 'Every Monday the file arrives by email.' } } }],
    })
    await card(intentStanding(intentRecord({ openQuestions: [question] })), (_call, host) => { host.now = intentStanding(chosen, { version: 'v2' }) })
    const under = (): string[] => line('spec-intent-question').getAllByTestId('spec-intent-criterion').map((item) => item.querySelector('button')!.textContent!.replace(/\s+/g, ' '))
    expect(under()).toEqual(['With no customer, Export is off.'])
    expect(texts('spec-intent-criterion')).not.toContain(c3!.text)
    fireEvent.click(screen.getAllByTestId('spec-intent-option')[1]!)
    await waitFor(() => expect(under()).toEqual(['On Monday at 9:00 there is one email. New']))
    expect(screen.getByTestId('spec-intent-outcome')).toHaveValue('Every Monday the file arrives by email.')
    expect(texts('spec-intent-decision')).toEqual([d2!.text])
    // What goes with it is one line, that opens to say what.
    const gone = line('spec-intent-taken-out')
    expect(gone.queryByText(c3!.text)).not.toBeInTheDocument()
    fireEvent.click(gone.getByRole('button', { name: 'This takes out 2 things' }))
    expect(gone.getAllByRole('listitem').map((item) => item.textContent)).toEqual([c3!.text, d1!.text])
  })

  it('says in words the one thing that goes with an answer, before they agree to it', async () => {
    await card(intentStanding(intentRecord({ openQuestions: [{ question: 'Is it for everybody?', options: [{ text: 'Yes', recommended: true as const, drop: ['C4'] }, { text: 'No' }] }] })))
    expect(line('spec-intent-question').getByTestId('spec-intent-taken-out')).toHaveTextContent('This takes out: It looks like the rest of the screen.')
    expect(texts('spec-intent-criterion')).toEqual(intentRecord().criteria.slice(0, 3).map((criterion) => criterion.text))
  })

  it('can be left to the agent, or said in their own words', async () => {
    const { calls } = await card(intentStanding(intentRecord({ openQuestions: [archived()] }), { stage: 'asks' }))
    fireEvent.click(screen.getByText('Let the agent decide'))
    await waitFor(() => expect(items(calls)).toEqual([{ question: 0, asked: 'Do the archived customers go in the file?', delegated: true }]))
    const other = screen.getByTestId('spec-intent-other')
    fireEvent.click(other)
    expect(other).toHaveAttribute('aria-expanded', 'true')
    const field = screen.getByLabelText('Your answer to: Do the archived customers go in the file?')
    expect(field).toHaveFocus()
    // Escape: what they typed is not said, and nothing else is closed by it.
    fireEvent.change(field, { target: { value: 'Never' } })
    const escaped = vi.fn()
    window.addEventListener('keydown', escaped)
    fireEvent.keyDown(field, { key: 'Escape' })
    window.removeEventListener('keydown', escaped)
    expect(escaped).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('spec-intent-answer')).not.toBeInTheDocument())
    press(screen.getByTestId('spec-intent-other'))
    // Enter says it. While a word is being composed, Enter only chooses the word.
    const again = screen.getByTestId('spec-intent-answer')
    fireEvent.change(again, { target: { value: 'Only the ones archived this year' } })
    fireEvent.keyDown(again, { key: 'Enter', isComposing: true })
    expect(again).toHaveFocus()
    fireEvent.keyDown(again, { key: 'Enter' })
    await waitFor(() => expect(items(calls)[1]).toEqual({ question: 0, asked: 'Do the archived customers go in the file?', answer: 'Only the ones archived this year' }))
    expect(items(calls)).toHaveLength(2)
  })

  it('is sent once they are not typing in it any more, and nothing they wrote before is lost', async () => {
    const plain = (question: string) => ({ question })
    const { calls } = await card(intentStanding(intentRecord({ openQuestions: [plain('Who can export?'), plain('What is the file called?')] }), { stage: 'asks' }))
    const [who, name] = screen.getAllByTestId('spec-intent-answer')
    act(() => who!.focus())
    fireEvent.change(who!, { target: { value: 'The owner' } })
    act(() => name!.focus())
    await act(() => new Promise((resolve) => { setTimeout(resolve, 20) }))
    // Still typing on the card: an answer now could move what they have under their hands.
    expect(calls).toHaveLength(0)
    fireEvent.change(name!, { target: { value: 'customers.csv' } })
    act(() => name!.blur())
    await waitFor(() => expect(items(calls)).toEqual([{ question: 0, asked: 'Who can export?', answer: 'The owner' }, { question: 1, asked: 'What is the file called?', answer: 'customers.csv' }]))
  })

  it('is what the agent had decided, turned to what it offers, said another way, or left as it was', async () => {
    const [first] = intentRecord().decisions
    const { calls } = await card(intentStanding(intentRecord()), (call, host) => {
      if ('turn' in (call.body as object)) host.now = intentStanding(intentRecord({ decisions: [{ ...first!, text: first!.otherwise!.text, by: 'person', turned: { text: first!.text, reason: first!.reason, at: '1' } }, intentRecord().decisions[1]!] }))
      if ('back' in (call.body as object)) host.now = intentStanding(intentRecord())
    })
    open('spec-intent-decision')
    expect(line('spec-intent-decision').getByText('Orders has its own there, and people already look for it in that place.', { exact: false })).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-intent-turn'))
    await waitFor(() => expect(screen.getAllByTestId('spec-intent-decision')[0]).toHaveTextContent('It goes in the menu of the three dots. As you askedIt was: The button goes at the top, beside the search.'))
    fireEvent.click(screen.getByTestId('spec-intent-back'))
    await waitFor(() => expect(screen.getByTestId('spec-intent-turn')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('spec-intent-other-way'))
    type(screen.getByTestId('spec-intent-instead'), 'In the header of the list')
    await waitFor(() => expect(items(calls)).toEqual([{ decision: 'D1', turn: true }, { decision: 'D1', back: true }, { decision: 'D1', instead: 'In the header of the list' }]))
  })

  it('is also what they asked for in words before anybody decided it: it says so, and needs no reason of the agent', async () => {
    await card(intentStanding(intentRecord({ decisions: [...intentRecord().decisions, { id: 'D3', text: 'The file has no phone numbers.', reason: '', at: '1', by: 'person', defining: true }] })))
    expect(texts('spec-intent-decision')[2]).toBe('The file has no phone numbers. As you asked')
    open('spec-intent-decision', 2)
    expect(line('spec-intent-decision', 2).queryByText('Why')).not.toBeInTheDocument()
    expect(line('spec-intent-decision', 2).getByTestId('spec-intent-other-way')).toBeInTheDocument()
  })

  it('is also what does not wait for them: it is said with the rest that was decided, and answered there', async () => {
    const left = { question: 'Where does the code go?', changes: 'It decides who maintains it.', delegated: true }
    const taken = { question: 'How long is the file kept?', options: [{ text: 'It is not kept', recommended: true as const }, { text: 'Thirty days' }], answer: 'It is not kept', settledBy: 'recommended' as const }
    const { calls } = await card(intentStanding(intentRecord({ openQuestions: [left, taken] })), (call, host) => {
      const { question, option, answer } = call.body as { question: number; option?: number; answer?: string }
      const questions = [...host.now.record.openQuestions]
      questions[question] = { ...questions[question]!, delegated: undefined, answer: answer ?? questions[question]!.options![option!]!.text, settledBy: 'person' }
      host.now = intentStanding(intentRecord({ openQuestions: questions }), { version: `v${host.calls.length + 2}` })
    })
    expect(screen.queryByTestId('spec-intent-question')).not.toBeInTheDocument()
    expect(texts('spec-intent-left')).toEqual(['Where does the code go? I will decide it as I build', 'How long is the file kept? It is not kept'])
    open('spec-intent-left')
    type(line('spec-intent-left').getByTestId('spec-intent-answer'), 'Beside the one of the orders')
    await waitFor(() => expect(texts('spec-intent-left')[0]).toContain('Where does the code go? Beside the one of the orders'))
    open('spec-intent-left', 1)
    fireEvent.click(line('spec-intent-left', 1).getByText('Thirty days'))
    // It stays under their hand, with what they said.
    await waitFor(() => expect(texts('spec-intent-left')[1]).toContain('How long is the file kept? Thirty days'))
    expect(line('spec-intent-left', 1).getByText('Thirty days').closest('button')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('spec-intent-question')).not.toBeInTheDocument()
    expect(items(calls)).toEqual([{ question: 0, asked: left.question, answer: 'Beside the one of the orders' }, { question: 1, asked: taken.question, option: 1, chosen: 'Thirty days' }])
  })

  it('is asked of them again when nothing can go on without it', async () => {
    const plain = { question: 'Who can export?', delegated: true }
    const host = await card(intentStanding(intentRecord({ openQuestions: [plain] })))
    expect(screen.queryByTestId('spec-intent-question')).not.toBeInTheDocument()
    await becomes(host, intentStanding(intentRecord({ openQuestions: [{ question: 'Who can export?' }] }), { stage: 'asks' }))
    expect(screen.getByTestId('spec-intent-question')).toHaveTextContent('Who can export?')
    expect(screen.queryByTestId('spec-intent-left')).not.toBeInTheDocument()
  })
})

describe('what they correct on it', () => {
  it('is any criterion, how it is shown, who judges it, one more or one less', async () => {
    const { calls } = await card(intentStanding(intentRecord()))
    open('spec-intent-criterion')
    const first = line('spec-intent-criterion')
    expect(first.getByTestId('spec-intent-shown')).toHaveValue('Set the list to Active, press Export and open the file: 2 rows.')
    type(first.getByRole('textbox', { name: 'Criterion C1' }), 'The file has the rows of the list.')
    type(first.getByTestId('spec-intent-shown'), 'Open the file.')
    fireEvent.click(first.getByRole('button', { name: 'For you to judge' }))
    fireEvent.click(first.getByTestId('spec-intent-remove'))
    fireEvent.click(screen.getByTestId('spec-intent-add'))
    type(screen.getByTestId('spec-intent-add-criterion'), 'It takes less than 2 s with 10,000 customers.')
    await waitFor(() => expect(items(calls)).toEqual([
      { criterion: 'C1', text: 'The file has the rows of the list.' }, { criterion: 'C1', shown: 'Open the file.' }, { criterion: 'C1', kind: 'judgement' }, { criterion: 'C1', remove: true }, { text: 'It takes less than 2 s with 10,000 customers.' },
    ]))
  })

  it('leaves a criterion as it was when they empty it: there is another way to take it out', async () => {
    const { calls } = await card(intentStanding(intentRecord()))
    open('spec-intent-criterion')
    const field = line('spec-intent-criterion').getByRole('textbox', { name: 'Criterion C1' })
    type(field, ' ')
    expect(field).toHaveValue(intentRecord().criteria[0]!.text)
    expect(calls).toHaveLength(0)
  })

  it('is the text of it too, where it is read, and only what they changed is sent', async () => {
    const { calls } = await card(intentStanding(intentRecord()))
    type(screen.getByTestId('spec-intent-title'), 'Download the customers')
    type(screen.getByTestId('spec-intent-outcome'), 'One press downloads the customers in front of you.')
    fireEvent.click(screen.getByTestId('spec-intent-fold-outOfScope'))
    type(screen.getByTestId('spec-intent-out-of-scope'), '- The Excel format (.xlsx).\n\n• The orders.')
    await waitFor(() => expect(calls.filter((call) => call.path === '/tickets/7/record/intent').map((call) => call.body)).toEqual([{ title: 'Download the customers' }, { outcome: 'One press downloads the customers in front of you.' }, { outOfScope: ['The Excel format (.xlsx).', 'The orders.'] }]))
  })

  it('tells what the agent reworded or added since they last had it in front, and what it said before', async () => {
    const host = await card(intentStanding(intentRecord()))
    expect(screen.queryByText('New')).not.toBeInTheDocument()
    const reworded = intentRecord().criteria.map((criterion) => criterion.id === 'C3' ? { ...criterion, text: 'With no customer in the list, Export is off and says “There is nothing to export”.' } : criterion)
    act(() => see(false))
    await becomes(host, intentStanding(intentRecord({ criteria: [...reworded, { id: 'C5', text: 'The file has the columns of the list.', kind: 'checkable', accepted: false, proposedBy: 'agent' }] }), { version: 'v2' }))
    act(() => see(true))
    const rows = screen.getAllByTestId('spec-intent-criterion')
    expect(rows.map((row) => row.getAttribute('data-fresh'))).toEqual([null, null, 'changed', null, 'new'])
    open('spec-intent-criterion', 2)
    expect(rows[2]).toHaveTextContent('It used to say: With no customer in the list, Export is off and says why.')
    // Once they have opened it, it is what it says.
    expect(rows[2]).not.toHaveAttribute('data-fresh')
  })

  it('tells it of how a criterion is shown and who judges it too, inside its line', async () => {
    const host = await card(intentStanding(intentRecord()))
    await becomes(host, intentStanding(intentRecord({ criteria: intentRecord().criteria.map((criterion) => criterion.id === 'C1' ? { ...criterion, shown: 'Count the rows.', kind: 'judgement' } : criterion) }), { version: 'v2' }))
    const [row] = screen.getAllByTestId('spec-intent-criterion')
    expect(row).toHaveTextContent('Changed')
    open('spec-intent-criterion')
    expect(row).not.toHaveTextContent('Changed')
    expect(row).toHaveTextContent('It used to say: Set the list to Active, press Export and open the file: 2 rows.')
    expect(row).toHaveTextContent('It used to say: Can be checked')
  })

  it('tells it of what is folded too, on the word that opens it', async () => {
    const small = { small: true, version: 'v2' }, host = await card(intentStanding(intentRecord(), { small: true }))
    await becomes(host, intentStanding(intentRecord({ outOfScope: [...intentRecord().outOfScope, 'The orders.'] }), small))
    expect(screen.getByTestId('spec-intent-details')).toHaveTextContent('Details · 2 decisions of mine Changed')
    fireEvent.click(screen.getByTestId('spec-intent-details'))
    const fold = screen.getByTestId('spec-intent-fold-outOfScope')
    expect([screen.getByTestId('spec-intent-details').dataset.fresh, fold.dataset.fresh]).toEqual([undefined, 'changed'])
    fireEvent.click(fold)
    expect(fold).not.toHaveAttribute('data-fresh')
    expect(screen.getByTestId('spec-intent-folds')).toHaveTextContent(`It used to say: ${intentRecord().outOfScope.join(' ')}`)
  })

  it('does not call new what they have just written themselves', async () => {
    await card(intentStanding(intentRecord()), (call, host) => {
      const given = call.body as { text?: string }
      if (given.text) host.now = intentStanding(intentRecord({ criteria: [...intentRecord().criteria, { id: 'C5', text: given.text, kind: 'checkable', accepted: true, proposedBy: 'person' }] }), { version: 'v2' })
    })
    fireEvent.click(screen.getByTestId('spec-intent-add'))
    type(screen.getByTestId('spec-intent-add-criterion'), 'It takes less than 2 s.')
    await waitFor(() => expect(screen.getAllByTestId('spec-intent-criterion')).toHaveLength(5))
    expect(screen.getAllByTestId('spec-intent-criterion')[4]).not.toHaveAttribute('data-fresh')
    expect(screen.queryByTestId('spec-intent-add-criterion')).not.toBeInTheDocument()
  })

  it('says what their answer does to the criteria, and not what they have just read in it', async () => {
    const text = 'The file opens in columns in a spreadsheet in English.'
    await card(intentStanding(intentRecord({ openQuestions: [separator()] })), (call, host) => {
      if ((call.body as { option?: number }).option !== 1) return
      host.now = intentStanding(intentRecord({ openQuestions: [separator({ answer: 'Comma', settledBy: 'person', wrote: [{ id: 'C5', text }] })], criteria: [...intentRecord().criteria, { id: 'C5', text, kind: 'checkable', accepted: false, proposedBy: 'agent' }] }), { version: 'v2' })
    })
    fireEvent.click(screen.getAllByTestId('spec-intent-option')[1]!)
    expect(await screen.findByTestId('spec-intent-careful')).toHaveTextContent('whoever opens it in Spanish will see it all in one column.')
    expect([...screen.getByTestId('spec-intent-card').querySelectorAll('[data-fresh]')].map((item) => item.getAttribute('data-criterion-id'))).toEqual(['C5'])
  })

  it('tells a refusal in its own words, and a failure of Specrails as such', async () => {
    let status = 409
    await card(intentStanding(intentRecord()), () => ({ status, body: status === 409 ? { error: 'intent_only', detail: 'This Spec is already saved.' } : { error: 'specrails_failure', detail: 'The Intent could not be written.' } }))
    fireEvent.click(screen.getByTestId('spec-intent-add'))
    type(screen.getByTestId('spec-intent-add-criterion'), 'One more.')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That could not be done', expect.objectContaining({ detail: 'This Spec is already saved.' })))
    status = 502
    type(screen.getByTestId('spec-intent-outcome'), 'Something else.')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Specrails itself failed. Nothing you did caused it.', expect.objectContaining({ detail: 'The Intent could not be written.' })))
  })
})

describe('what Auto Check would still change', () => {
  const marks = [mark(), mark({ id: 'M2', about: 'coverage', criterionId: undefined, text: 'Nothing says who can export.', suggestion: undefined }), mark({ id: 'M3', about: 'question', criterionId: undefined, text: 'What is the separator?', state: 'resolved', settled: { by: 'agent', text: 'A semicolon, like the orders.', where: 'docs/exports.md', at: '' } })]
  it('is used, called fine, or left to the agent to sort out', async () => {
    const { calls } = await card(intentStanding(intentRecord({ marks, readerSeen: {} })))
    expect(screen.getByTestId('spec-intent-fold-check')).toHaveTextContent('Auto Check: 2 things it would still change')
    fireEvent.click(screen.getByTestId('spec-intent-fold-check'))
    const rows = screen.getAllByTestId('spec-mark')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('About: With no customer in the list, Export is off and says why.It suggests: With no customer'), expect.stringContaining('Nothing says who can export.'),
      // What was settled without them says with what, and where the answer was.
      'What is the separator?A semicolon, like the orders. (docs/exports.md)',
    ])
    fireEvent.click(within(rows[0]!).getByTestId('spec-mark-apply'))
    fireEvent.click(within(rows[1]!).getByTestId('spec-mark-dismiss'))
    fireEvent.click(within(rows[1]!).getByTestId('spec-mark-ask'))
    await waitFor(() => expect(calls).toEqual([
      { method: 'PUT', path: '/tickets/7/record/intent/item', body: { criterion: 'C3', text: marks[0]!.suggestion, answers: ['M1'] } },
      { method: 'POST', path: '/tickets/7/record/marks/M2/dismiss', body: {} },
      { method: 'POST', path: '/tickets/7/record/ask-agent', body: { mark: 'M2' } },
    ]))
    expect(await within(rows[1]!).findByRole('status')).toHaveTextContent('Sent to the agent')
  })

  it('comes with who Auto Check is, where it is named and where what it said is', async () => {
    const who = 'Auto Check is a second reader. It knows what you wrote, but not what the agent answered. It marks what is vague or missing before anything is built.'
    await card(intentStanding(intentRecord({ marks, readerSeen: {} })))
    expect(screen.getByTestId('spec-intent-state-words')).toHaveAttribute('title', who)
    fireEvent.click(screen.getByTestId('spec-intent-fold-check'))
    expect(within(screen.getByTestId('spec-intent-folds')).getByText(who)).toBeInTheDocument()
  })

  it('is not shown while it is still being settled: it would be gone before they read it', async () => {
    await card(intentStanding(intentRecord({ marks, reading: { state: 'settling', round: 1, startedAt: '' } }), { stage: 'checking' }))
    expect(screen.queryByTestId('spec-intent-fold-check')).not.toBeInTheDocument()
  })

  it('can be left to it whole, from the menu, while something is left', async () => {
    const { calls } = await card(intentStanding(intentRecord({ marks, readerSeen: {} })))
    fireEvent.click(screen.getByTestId('spec-panel-more'))
    fireEvent.click(await screen.findByTestId('spec-action-auto-check'))
    await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: '/tickets/7/record/auto-check', body: {} }]))
  })

  it('says once it is over what it did by itself', async () => {
    await card(intentStanding(intentRecord({ autoCheck: { state: 'needs-you', pass: 2, maxPasses: 2, startedAt: '', endedAt: '', reason: 'marks', changes: [{ kind: 'reworded', pass: 1, criterionId: 'C1', text: 'Within 2 s.', before: 'Fast.' }] }, marks: [mark()], readerSeen: {} })))
    fireEvent.click(screen.getByTestId('spec-intent-fold-check'))
    const report = screen.getByTestId('spec-auto-check-report')
    expect(report).toHaveTextContent('1 criterion reworded')
    expect(within(report).getByText('Fast.').tagName).toBe('DEL')
  })
})
