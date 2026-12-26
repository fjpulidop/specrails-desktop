// What the person writes on the card of an Intent, whatever happens to it meanwhile.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', async () => ({ useSharedWebSocket: (await import('./fake-socket')).useFakeSocket }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
vi.mock('../../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: 'p1', projects: [] }) }))

import { appAttention } from '../../../../../lib/attention/app-attention'
import { useWritten, writeThere } from '../../../../cloud-profiles/hooks/useWrittenThere'
import type { SpecRecord } from '../../../lib/spec-record'
import { KeptAgreements } from '../KeptAgreements'
import { accepts, agreed, asked, becomes, begin, beingRead, card, end, goesOn, leave, note, onScreen, press, read, saved, settled, state, takenBack, typeIn, wait, windowWith, writes, type Answers } from './card-harness'
import { archived, intentHost, intentRecord, intentStanding, separator } from './intent-fixtures'

beforeEach(() => { begin(); notifyError.mockReset(); vi.spyOn(appAttention, 'dispatch').mockImplementation(async () => 'none') })
afterEach(end)

const FAILS = { status: 502, body: { error: 'specrails_failure', detail: 'The Spec could not be written.' } }
/** The host fails to write until the test lets it. */
const failing = (): { answers: Answers; mend: () => void } => { let isDown = true; return { answers: (call, host) => isDown && /\/record\/intent/.test(call.path) ? FAILS : writes()(call, host), mend: () => { isDown = false } } }
const criterion = (at: number): HTMLElement => screen.getAllByTestId('spec-intent-criterion')[at]!
/** Opens the words of a criterion to correct them. */
const open = (at: number): HTMLTextAreaElement => { press(within(criterion(at)).getAllByRole('button')[0]!); return within(criterion(at)).getAllByRole<HTMLTextAreaElement>('textbox')[0]! }
const reworded = (id: string, text: string): Partial<SpecRecord> => ({ criteria: intentRecord().criteria.map((each) => each.id === id ? { ...each, text } : each) })

describe('a correction that cannot be written', () => {
  it('stops what they pressed after it, says so in its place, and goes once it can', async () => {
    const { answers, mend } = failing(), host = await card(read({}, 'v1'), answers)
    leave(typeIn('spec-intent-outcome', 'It downloads the orders.'))
    press('spec-intent-build')
    await waitFor(() => expect(screen.getByTestId('spec-intent-not-saved')).toHaveTextContent('This is not saved'))
    expect([agreed(host), screen.getByTestId<HTMLTextAreaElement>('spec-intent-outcome').value]).toEqual([[], 'It downloads the orders.'])
    // Nothing is agreed to while it is like that, and pressing takes them to it.
    expect(note()).toHaveTextContent('Something you wrote is not saved')
    press('spec-intent-build'); await settled()
    expect(agreed(host)).toEqual([])
    expect(screen.getByTestId('spec-intent-outcome')).toHaveFocus()
    mend()
    press('spec-intent-save-again')
    await waitFor(() => expect(screen.queryByTestId('spec-intent-not-saved')).not.toBeInTheDocument())
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }]))
  })

  it('stops it too when it is one of the options of a question: the one that stood is not what they said', async () => {
    const host = await card(read({ openQuestions: [separator()] }, 'v1'), failing().answers)
    press(screen.getAllByTestId('spec-intent-option')[1]!)
    press('spec-intent-build')
    await waitFor(() => expect(note()).toHaveTextContent('Your last change was not saved. Look at it before you go on'))
    expect(agreed(host)).toEqual([])
  })

  it('says how long it can be when it was too long', async () => {
    await card(read({}, 'v1'), (call, host) => call.path.endsWith('/record/intent') ? { status: 409, body: { error: 'too-long', detail: 'outcome is longer than 4000 characters.' } } : accepts()(call, host))
    leave(typeIn('spec-intent-outcome', 'It downloads the orders. '.repeat(200)))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ detail: 'It is too long: 4,000 characters at most' })))
  })
})

describe('a field with nothing typed in it', () => {
  it.each<[string, () => HTMLTextAreaElement, Partial<SpecRecord>]>([
    ['the outcome', () => screen.getByTestId('spec-intent-outcome'), { outcome: 'The agent says it another way.' }],
    ['the title', () => screen.getByTestId('spec-intent-title'), { title: 'Download the customers' }],
    ['a criterion opened to be read', () => open(2), reworded('C3', 'It says “There is nothing to export”.')],
  ])('follows the agent, and leaving it writes nothing: %s', async (_what, find, says) => {
    const host = await card(read({}, 'v1')), field = find()
    field.focus()
    await becomes(host, read(says))
    expect(field.value).toBe(says.outcome ?? says.title ?? says.criteria![2]!.text)
    leave(field); await settled()
    expect(host.calls).toEqual([])
  })

  it('typed over something that has changed since, keeps theirs and says what it says now', async () => {
    const host = await card(read({}, 'v1'), writes()), field = typeIn('spec-intent-outcome', 'It downloads the ord')
    await becomes(host, read({ outcome: 'The agent says it another way.' }))
    expect([field.value, document.activeElement === field]).toEqual(['It downloads the ord', true])
    expect(screen.getByTestId('spec-intent-says-now')).toHaveTextContent('It says now: The agent says it another way.')
  })
})

describe('what is half typed when the card changes under it', () => {
  const WORDS = 'And the archived ones never go in it, whatever the filter says'
  const asks = (question: string, version = 'v1') => intentStanding(intentRecord({ openQuestions: [archived({ question, options: undefined })] }), { stage: 'asks', version })
  const add = (): void => { press('spec-intent-add'); typeIn('spec-intent-add-criterion', WORDS) }
  const another = { id: 'C5', text: 'The file opens in columns.', kind: 'checkable' as const, accepted: false, proposedBy: 'agent' as const }
  const instead = (): void => {
    const line = screen.getAllByTestId('spec-intent-decision')[1]!
    press(within(line).getAllByRole('button')[0]!); press(within(line).getByTestId('spec-intent-other-way'))
    typeIn('spec-intent-instead', WORDS)
  }
  it.each<[what: string, before: ReturnType<typeof read>, types: () => void, after: ReturnType<typeof read>]>([
    ['a criterion they are adding, when the agent adds another', read({}, 'v1'), add, read({ criteria: [...intentRecord().criteria, another] })],
    ['a criterion they are adding, when the agent takes one out', read({}, 'v1'), add, read({ criteria: intentRecord().criteria.slice(0, 3) })],
    ['a criterion they are correcting, when it is taken out', read({}, 'v1'), () => { typeIn(open(3), WORDS) }, read({ criteria: intentRecord().criteria.slice(0, 3) })],
    ['an answer, when the same is asked with other words', asks('Who can export?'), () => { typeIn('spec-intent-answer', WORDS) }, asks('Who is allowed to export?', 'v2')],
    ['an answer, when the question is settled', asks('Who can export?'), () => { typeIn('spec-intent-answer', WORDS) }, read({ openQuestions: [] })],
    ['another way to do something, when that decision goes', read({}, 'v1'), instead, read({ decisions: intentRecord().decisions.slice(0, 1) })],
    ['the same, folded in a small change', read({}, 'v1'), instead, read({ small: { on: true, by: 'agent' } as never }, 'v2', true)],
    ['the problem that was missing, when the agent writes one', intentStanding(intentRecord({ problem: '' }), { stage: 'incomplete' }), () => { typeIn('spec-intent-problem', WORDS) }, read()],
    ['the outcome, when it is agreed to somewhere else', read({}, 'v1'), () => { typeIn('spec-intent-outcome', WORDS) }, saved({ state: 'building', mode: 'alone', conversationId: 'conv-9' })],
  ])('is still in front of them: %s', async (_what, before, types, after) => {
    const host = await card(before, (call, host) => /\/record\/intent/.test(call.path) ? { status: 409, body: { error: 'changed-since', detail: '' } } : accepts()(call, host))
    types()
    await becomes(host, after); await wait(60)
    expect(onScreen()).toContain(WORDS)
  })

  it('is where they are taken when it loses its place, and the card says where it is until they do something with it', async () => {
    const host = await card(read({}, 'v1'))
    typeIn(open(3), WORDS)
    await becomes(host, read({ criteria: intentRecord().criteria.slice(0, 3) }))
    const kept = screen.getByTestId('spec-intent-unplaced')
    expect(kept).toHaveTextContent(WORDS)
    // On none of its buttons: they were about to press Enter.
    await waitFor(() => expect(kept).toHaveFocus())
    expect(note()).toHaveTextContent('What you were writing is above: what it was about has gone')
    act(() => screen.getByTestId('spec-intent-title').focus())
    fireEvent.click(screen.getByTestId('spec-intent-says-where'))
    expect(kept).toHaveFocus()
    press('spec-intent-unplaced-drop')
    expect(note()).not.toHaveTextContent('What you were writing is above')
  })

  it('does not take them away from something else they are writing', async () => {
    const host = await card(intentStanding(intentRecord({ openQuestions: [archived({ options: undefined })] }), { stage: 'asks' }), (call, host) => {
      if (!call.path.endsWith('/intent/item')) return undefined
      host.now = read()
      return { status: 409, body: { error: 'changed-since', detail: '' } }
    })
    const answer = typeIn('spec-intent-answer', 'Only the owner'), title = screen.getByTestId<HTMLTextAreaElement>('spec-intent-title')
    typeIn(title, 'Download'); expect(answer).not.toHaveFocus()
    await becomes(host, read()); await wait(60)
    expect(screen.getByTestId('spec-intent-unplaced')).toHaveTextContent('Only the owner')
    expect(title).toHaveFocus()
  })

  it('is written when they go to another mission, and what lost its place is there when they come back', async () => {
    const host = intentHost(asks('Who can export?'), (call, host) => {
      if (!call.path.endsWith('/intent/item')) return writes()(call, host)
      host.now = read()
      return { status: 409, body: { error: 'changed-since', detail: '' } }
    })
    const { rerender } = render(windowWith('conv-1'))
    await screen.findByTestId('spec-intent-card')
    leave(typeIn('spec-intent-answer', 'Only the owner'))
    expect(await screen.findByTestId('spec-intent-unplaced')).toHaveTextContent('Only the owner')
    typeIn('spec-intent-outcome', WORDS)
    rerender(<KeptAgreements />)
    await waitFor(() => expect(host.calls.at(-1)?.body).toEqual({ outcome: WORDS }))
    rerender(windowWith('conv-1'))
    expect(await screen.findByTestId('spec-intent-unplaced')).toHaveTextContent('Only the owner')
  })

  it('goes on in the message of its conversation once it is not an Intent any more', async () => {
    const Message = () => <p data-testid="message">{useWritten('conv-1').text}</p>, host = intentHost(read({}, 'v1'), accepts())
    render(windowWith('conv-1', <Message />))
    await screen.findByTestId('spec-intent-card')
    typeIn('spec-intent-outcome', WORDS)
    await becomes(host, saved({ state: 'building', mode: 'live', conversationId: 'conv-1' })); await wait(60)
    press('spec-intent-unplaced-put')
    expect(screen.getByTestId('message')).toHaveTextContent(WORDS)
    expect(screen.queryByTestId('spec-intent-unplaced')).not.toBeInTheDocument()
    writeThere('conv-1', '')
  })

  it('keeps two answers when the questions change places, each with its own', async () => {
    const [who, when, where] = ['Who can export?', 'And when?', 'Where from?'].map((question) => archived({ question, options: undefined })) as [ReturnType<typeof archived>, ReturnType<typeof archived>, ReturnType<typeof archived>]
    const host = await card(intentStanding(intentRecord({ openQuestions: [who, when, where] }), { stage: 'asks' }))
    const fields = (): HTMLTextAreaElement[] => screen.getAllByTestId<HTMLTextAreaElement>('spec-intent-answer')
    typeIn(fields()[0]!, 'The owner')
    fields()[1]!.focus(); await settled()
    expect(host.calls).toEqual([])
    await becomes(host, intentStanding(intentRecord({ openQuestions: [when, where] }), { stage: 'asks', version: 'v2' }))
    typeIn(fields()[0]!, 'On Mondays')
    fields()[1]!.focus(); leave(fields()[1]!); await wait(60)
    const said = JSON.stringify(host.calls.map((call) => call.body)) + onScreen()
    expect([said.includes('The owner'), said.includes('On Mondays')]).toEqual([true, true])
    expect(host.calls.map((call) => call.body)).toContainEqual({ question: 0, asked: 'And when?', answer: 'On Mondays' })
  })

  it('keeps a second criterion typed while the first is still being written', async () => {
    const host = await card(read({}, 'v1'), (call, host) => {
      if (call.path.endsWith('/intent/item')) host.now = read({ criteria: [...host.now.record.criteria, { id: `C${host.now.record.criteria.length + 1}`, text: (call.body as { text: string }).text, kind: 'checkable', accepted: true, proposedBy: 'person' }] })
    })
    const served = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { await new Promise((resolve) => { setTimeout(resolve, 60) }); return served(input, init) }))
    press('spec-intent-add')
    fireEvent.keyDown(typeIn('spec-intent-add-criterion', 'The first one'), { key: 'Enter' })
    leave(typeIn('spec-intent-add-criterion', 'The second one, which is longer'))
    await waitFor(() => expect(host.calls.map((call) => call.body)).toEqual([{ text: 'The first one' }, { text: 'The second one, which is longer' }]))
    await waitFor(() => expect(screen.getAllByTestId('spec-intent-criterion')).toHaveLength(6))
  })
})

describe('a yes and what they are still writing', () => {
  it('comes back from Specrails before their change gets there, waits for them to finish, and goes again with it', async () => {
    const host = await card(beingRead(), (call, host) => {
      const answer = writes()(call, host)
      if (call.path.endsWith('/record/intent')) host.now = { ...beingRead(call.body as object), kept: null }
      return answer
    })
    press('spec-intent-build'); await settled()
    const field = typeIn('spec-intent-outcome', 'It downloads the orders')
    await waitFor(() => expect(asked(host)).toEqual(['agree', 'undo']))
    expect([takenBack(host), note().textContent]).toEqual([[{ waiting: true }], 'It waits for you to finish writing. Press again if you think better of it'])
    // It has been read meanwhile: nothing goes without what they are writing.
    await becomes(host, read()); await wait(60)
    expect([asked(host), onScreen().includes('It downloads the orders')]).toEqual([['agree', 'undo'], true])
    leave(field)
    await waitFor(() => expect(asked(host)).toEqual(['agree', 'undo', 'intent', 'agree']))
    await goesOn(host)
    expect(state()).toBe('building')
  })

  it('is not given with half a sentence when it is the window that they leave', async () => {
    const host = await card(beingRead(), writes())
    press('spec-intent-build'); await settled()
    const field = typeIn('spec-intent-outcome', 'It downloads the customers who')
    fireEvent.blur(field)
    await becomes(host, read()); await wait(60)
    expect([asked(host), document.activeElement === field]).toEqual([['agree', 'undo'], true])
  })

  it('leaves the keyboard where they are writing when it cannot go on', async () => {
    const host = await card(beingRead({ openQuestions: [separator()] }), accepts())
    press('spec-intent-build'); await settled()
    const field = typeIn('spec-intent-outcome', 'It downloads the ord')
    await becomes(host, read({ openQuestions: [separator()], ...reworded('C3', 'It says why.') })); await wait(60)
    expect(document.activeElement).toBe(field)
  })

  it.each([['taken', {}], ['typed', { options: undefined }]])('goes at once with the answer that held it, %s', async (how, over) => {
    const host = await card(intentStanding(intentRecord({ openQuestions: [archived(over)] }), { stage: 'asks' }), (call, host) => {
      if (!call.path.endsWith('/intent/item')) return accepts()(call, host)
      host.now = read({ openQuestions: [archived({ ...over, answer: 'All of them', settledBy: 'person' })] })
      return undefined
    })
    if (how === 'taken') press(screen.getAllByTestId('spec-intent-option')[1]!); else leave(typeIn('spec-intent-answer', 'All of them'))
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }]))
  })

  it('is asked for what they had in front with their last correction, also from its limits', async () => {
    const host = await card(read({}, 'v1'), writes(accepts('conv-9'))), served = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { if (String(input).endsWith('/record/intent')) await new Promise((resolve) => { setTimeout(resolve, 120) }); return served(input, init) }))
    leave(typeIn('spec-intent-outcome', 'It downloads the orders.'))
    press('spec-intent-limits')
    const dialog = await screen.findByTestId('spec-launch-dialog')
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2', decided: true }]))
  })
})

describe('the keyboard in a field', () => {
  it('Enter says a sentence and stays in it; Escape leaves what it said, and once more is for whatever holds the card', async () => {
    const outside = vi.fn(), host = intentHost(read({}, 'v1'), writes())
    render(<div onKeyDown={(event) => { if (event.key === 'Escape') outside() }}>{windowWith('conv-1')}</div>)
    await screen.findByTestId('spec-intent-card')
    const field = typeIn('spec-intent-title', 'Download the customers')
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(host.calls.map((call) => call.body)).toEqual([{ title: 'Download the customers' }]))
    expect(screen.getByTestId('spec-intent-title')).toHaveFocus()
    typeIn('spec-intent-title', 'Half of it')
    fireEvent.keyDown(field, { key: 'Escape' })
    expect([field.value, document.activeElement === field, outside.mock.calls.length]).toEqual(['Download the customers', true, 0])
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(outside).toHaveBeenCalledTimes(1)
    leave(field); await settled()
    expect(host.calls).toHaveLength(1)
  })

  it('while a word is being composed, Escape takes back the word and not what they wrote', async () => {
    await card(read({}, 'v1'))
    const field = typeIn('spec-intent-outcome', '一覧にある顧客をファイルに書き出す。へんかん')
    fireEvent.keyDown(field, { key: 'Escape', keyCode: 229, isComposing: true })
    expect(field.value).toContain('一覧にある顧客をファイルに書き出す。')
  })

  it('an answer of their own is gone on with, and not thrown away, by what it hangs from', async () => {
    const theirs = 'Only the ones who bought something this year.', host = await card(read({ openQuestions: [archived({ answer: theirs, settledBy: 'person' })] }))
    press('spec-intent-other'); await settled()
    expect([host.calls, onScreen().includes(theirs)]).toEqual([[], true])
    expect(screen.getByTestId('spec-intent-answer')).toHaveFocus()
  })
})
