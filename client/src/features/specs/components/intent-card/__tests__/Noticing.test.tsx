// What the person has had in front of what the card of an Intent says: nothing changes, and nothing is agreed to, without it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', async () => ({ useSharedWebSocket: (await import('./fake-socket')).useFakeSocket }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
vi.mock('../../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: 'p1', projects: [] }) }))

import { appAttention } from '../../../../../lib/attention/app-attention'
import type { SpecRecord, SpecStanding } from '../../../lib/spec-record'
import { SpecPanel } from '../../spec-panel/SpecPanel'
import { KeptAgreements } from '../KeptAgreements'
import { accepts, agreed, becomes, begin, beingRead, card, end, mark, note, person, press, read, saved, settled, state, wait, type Answers } from './card-harness'
import { fakeSocket } from './fake-socket'
import { archived, intentHost, intentRecord, intentStanding, separator, type IntentHost } from './intent-fixtures'

beforeEach(() => { begin(); notifyError.mockReset(); vi.spyOn(appAttention, 'dispatch').mockImplementation(async () => 'none') })
afterEach(end)

const criteria = (says: (at: number) => string): Partial<SpecRecord> => ({ criteria: Array.from({ length: 40 }, (_, at) => ({ id: `C${at + 1}`, text: says(at + 1), kind: 'checkable' as const, accepted: false, proposedBy: 'agent' as const })) })
const THIRD = '[data-criterion-id="C3"]'

describe('something that changes while they look at the card', () => {
  it('out of their sight is said where they press, and one press takes them to it', async () => {
    const host = await card(read(criteria((at) => `Thing ${at} is true.`), 'v1'), accepts())
    person.see(false, THIRD)
    expect(screen.queryByTestId('spec-intent-news')).not.toBeInTheDocument()
    await becomes(host, read(criteria((at) => at === 3 ? 'Thing 3 is NOT true.' : `Thing ${at} is true.`)))
    expect(screen.getByTestId('spec-intent-news')).toHaveTextContent('One thing is new or has changed where you cannot see it')
    press('spec-intent-news')
    expect(document.querySelector(THIRD)!.contains(document.activeElement)).toBe(true)
    // Once they have had it in front, nothing is said, and the press is a yes to it.
    person.see(true, THIRD)
    await waitFor(() => expect(screen.queryByTestId('spec-intent-news')).not.toBeInTheDocument())
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }]))
  })

  it('and is not told apart holds the first press, that shows it; the next one goes on', async () => {
    const host = await card(read(criteria((at) => `Thing ${at} is true.`), 'v1'), accepts())
    person.see(false, THIRD)
    await becomes(host, read(criteria((at) => at === 3 ? 'Thing 3 is NOT true.' : `Thing ${at} is true.`)))
    press('spec-intent-build'); await settled()
    expect(agreed(host)).toEqual([])
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    expect(document.querySelector(THIRD)!.contains(document.activeElement)).toBe(true)
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }]))
  })

  it('a moment before the press is not agreed to: nobody has read it', async () => {
    const host = await card(read({}, 'v1'), accepts())
    await becomes(host, read({ outcome: 'It DELETES the customers.' }))
    fireEvent.click(screen.getByTestId('spec-intent-build')); await settled()
    expect(agreed(host)).toEqual([])
    expect(document.activeElement).toHaveAttribute('data-part', 'outcome')
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toHaveLength(1))
  })

  it('is not news when what comes after it gets shorter: that line is a step of its plan now; what is said there in other words is', async () => {
    const says = (): string => screen.getByTestId('spec-intent-later').textContent ?? '', host = await card(read({ later: ['The Excel format (.xlsx).', 'The orders.'] }, 'v1'), accepts())
    await becomes(host, read({ later: ['The orders.'] }))
    expect(screen.getAllByTestId('spec-intent-later')).toHaveLength(1)
    expect(says()).not.toMatch(/Changed|It used to say/)
    await becomes(host, read({ later: ['The orders of last year.'] }))
    expect(says()).toMatch(/Changed It used to say: .*\n?The orders\./)
  })

  it('because of something they did is not news to them, and holds nothing', async () => {
    const host = await card(read({ openQuestions: [separator()] }, 'v1'), (call, host) => {
      if (!call.path.endsWith('/intent/item')) return accepts()(call, host)
      host.now = read({ criteria: [...intentRecord().criteria, { id: 'C5', text: 'The file opens in columns in a spreadsheet in English.', kind: 'checkable', accepted: true, proposedBy: 'agent' }], openQuestions: [separator({ answer: 'Comma', settledBy: 'person', wrote: [{ id: 'C5', text: 'The file opens in columns in a spreadsheet in English.' }] })] })
      return undefined
    })
    person.see(false, '[data-criterion-id="C5"]')
    press(screen.getAllByTestId('spec-intent-option')[1]!)
    await waitFor(() => expect(screen.getAllByTestId('spec-intent-criterion')).toHaveLength(5))
    expect(screen.queryByTestId('spec-intent-news')).not.toBeInTheDocument()
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toHaveLength(1))
  })

  it('and leaves nothing new says the usual again once the card says something else', async () => {
    const host = await card(read({ openQuestions: [separator()] }, 'v1'), (call) => call.path.endsWith('/intent/item') ? { status: 409, body: { error: 'unknown-criterion', detail: '' } } : undefined), usual = note().textContent
    const line = screen.getAllByTestId('spec-intent-criterion')[2]!
    press(within(line).getAllByRole('button')[0]!); press(within(line).getByTestId('spec-intent-remove'))
    await waitFor(() => expect(note()).toHaveTextContent('It has just changed. Read it again before you go on'))
    // What goes with their yes is said meanwhile too: they can press it as it is.
    expect(note()).toHaveTextContent(usual!)
    await becomes(host, read({ openQuestions: [separator()], criteria: intentRecord().criteria.filter(({ id }) => id !== 'C3') }))
    await waitFor(() => expect(note().textContent).toBe(usual))
  })
})

describe('after a cut', () => {
  it.each<[string, SpecStanding, string]>([
    ['what changed meanwhile is on the card', read({ outcome: 'What was written while nobody listened.' }), 'intent'],
    ['one that was saved somewhere else is not an Intent here any more', saved(), 'saved'],
  ])('%s', async (_what, next, becomesState) => {
    const host = await card(beingRead())
    fakeSocket.status('connecting')
    host.now = next
    await settled()
    fakeSocket.status('connected')
    await waitFor(() => expect(state()).toBe(becomesState))
    if (becomesState === 'intent') await waitFor(() => expect(screen.getByTestId('spec-intent-outcome')).toHaveValue('What was written while nobody listened.'))
  })
})

describe('while it is read again', () => {
  it('what they answer is written: the reading holds nothing', async () => {
    let over: () => void = () => undefined
    const isOver = new Promise<void>((resolve) => { over = resolve })
    const host = await card(intentStanding(intentRecord({ openQuestions: [separator()], reading: { state: 'failed', round: 1, startedAt: '', detail: '' } as SpecRecord['reading'] }), { stage: 'failed' })), served = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { if (String(input).endsWith('/record/check')) await isOver; return served(input, init) }))
    press('spec-intent-check'); await settled()
    press(screen.getAllByTestId('spec-intent-option')[1]!)
    await waitFor(() => expect(host.calls.map((call) => call.body)).toEqual([{ question: 0, asked: 'What separates the columns?', option: 1, chosen: 'Comma' }]))
    over(); await settled()
  })
})

describe('the page it drew, when it cannot be read', () => {
  const drawn = (hash = 'h1'): Partial<SpecRecord> => ({ sketch: { hash, at: '', note: 'Where Export goes' } })
  const page = (hash: string) => ({ body: { html: '<h1>Customers</h1>', note: 'Where Export goes', hash } })
  const none = { status: 404, body: { error: 'no-sketch', detail: '' } }
  /** Only the first one is here. */
  const onlyFirst: Answers = (call, host) => call.path.endsWith('/record/sketch') ? host.now.record.sketch?.hash === 'h1' ? page('h1') : none : accepts()(call, host)

  it('is said, with its words and the way to ask for it again', async () => {
    let isHere = false
    await card(read(drawn()), (call, host) => call.path.endsWith('/record/sketch') ? isHere ? page('h1') : none : accepts()(call, host))
    await waitFor(() => expect(screen.getByTestId('spec-intent-sketch-unread')).toHaveTextContent('There is a sketch of how it will look, and it could not be shown'))
    expect(screen.getByTestId('spec-intent-sketch')).toHaveTextContent('Where Export goes')
    isHere = true
    press('spec-intent-sketch-again')
    await waitFor(() => expect(screen.getByTestId('spec-intent-sketch-open')).toBeEnabled())
  })

  it('is asked for again when the connection is back', async () => {
    let isAway = true
    await card(read(drawn()), (call, host) => call.path.endsWith('/record/sketch') ? isAway ? { status: 503, body: { error: 'away', detail: '' } } : page('h1') : accepts()(call, host))
    await screen.findByTestId('spec-intent-sketch-unread')
    fakeSocket.status('disconnected'); await settled()
    isAway = false
    fakeSocket.status('connected')
    await waitFor(() => expect(screen.getByTestId('spec-intent-sketch-open')).toBeEnabled())
  })

  it('is marked when it is another one: a yes that comes back because of it says where', async () => {
    const host = await card(beingRead(drawn()), onlyFirst)
    await waitFor(() => expect(screen.getByTestId('spec-intent-sketch-open')).toBeEnabled())
    press('spec-intent-build'); await settled()
    await becomes(host, read(drawn('h2'), 'v3'))
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    await waitFor(() => expect(screen.getByTestId('spec-intent-sketch-unread')).toBeInTheDocument())
    expect(screen.getByTestId('spec-intent-sketch')).toHaveAttribute('data-fresh', 'changed')
  })
})

describe('what they press twice', () => {
  type Asked = SpecRecord['openQuestions'][number]
  const given = (host: IntentHost): unknown[] => host.calls.filter((call) => call.path.endsWith('/intent/item')).map((call) => { const { question: _question, asked: _asked, ...rest } = call.body as Record<string, unknown>; return rest })
  const answers = (asks: Asked): Answers => (call, host) => {
    if (!call.path.endsWith('/intent/item')) return accepts()(call, host)
    const { option, delegated, open } = call.body as { option?: number; delegated?: true; open?: true }
    const now = open ? asks : delegated ? { ...asks, delegated: true as const, settledBy: 'person' as const } : { ...asks, answer: asks.options![option!]!.text, settledBy: 'person' as const }
    host.now = intentStanding(intentRecord({ openQuestions: [now] }), { version: 'v2', stage: open && !asks.options!.some((each) => each.recommended) ? 'asks' : 'ready' })
    return undefined
  }
  /** The second half finds what the first one asked for already done. */
  const twice = async (node: HTMLElement): Promise<void> => { press(node); await wait(60); fireEvent.click(node); await wait(60) }
  it.each<[what: string, asks: Asked, find: () => HTMLElement, sends: object]>([
    ['an answer that is not the recommended one', separator() as Asked, () => screen.getAllByTestId('spec-intent-option')[1]!, { option: 1, chosen: 'Comma' }],
    ['the answer of a question that holds everything', archived() as Asked, () => screen.getAllByTestId('spec-intent-option')[0]!, { option: 0, chosen: 'Only what is in the list' }],
    ['leaving it to the agent', separator() as Asked, () => screen.getByTestId('spec-intent-delegate'), { delegated: true }],
  ])('counts once: %s', async (_what, asks, find, sends) => {
    const host = await card(intentStanding(intentRecord({ openQuestions: [asks] }), { stage: asks.options!.some((each) => each.recommended) ? 'ready' : 'asks' }), answers(asks))
    await twice(find())
    expect(given(host)).toEqual([sends])
    expect(find()).toHaveAttribute('aria-pressed', 'true')
  })

  it('settles one mark, and not the next one that comes to its place', async () => {
    const other = { ...mark, id: 'M2', criterionId: 'C1', text: 'Nobody says how long it takes.' }, dismissed: string[] = []
    await card(read({ marks: [mark, other], readerSeen: {} }), (call, host) => {
      const id = /\/marks\/([^/]+)\/dismiss$/.exec(call.path)?.[1]
      if (!id) return accepts()(call, host)
      dismissed.push(id)
      host.now = read({ marks: host.now.record.marks.map((each) => each.id === id ? { ...each, state: 'dismissed' as const } : each), readerSeen: {} })
      return undefined
    })
    press('spec-intent-fold-check')
    const where = { clientX: 40, clientY: 40 }, first = screen.getAllByTestId('spec-mark-dismiss')[0]!
    person.passes(1_000)
    fireEvent.click(first, where)
    await waitFor(() => expect(first).not.toBeInTheDocument())
    // The other one is there now, under the same place of the pointer.
    fireEvent.click(screen.getByTestId('spec-mark-dismiss'), where); await wait(40)
    expect(dismissed).toEqual(['M1'])
    person.passes(1_000)
    fireEvent.click(screen.getByTestId('spec-mark-dismiss'), where)
    await waitFor(() => expect(dismissed).toEqual(['M1', 'M2']))
  })
})

describe('the same Intent twice in a window', () => {
  const NEEDS = { place: { running: 2, most: 2 } }
  /** Every rail is busy until they say that it waits for one. */
  const asks = (limits: unknown[] = []): Answers => (call, host) => {
    if (call.path.endsWith('/commands')) return { body: { commands: [] } }
    if (call.method === 'GET' && call.path === '/spec-rules') return { body: { rules: host.now.rules, changed: [], defaults: {} } }
    if (call.path.endsWith('/rules/budget')) { limits.push((call.body as { value?: unknown }).value); return undefined }
    if (call.path.endsWith('/agree') && !(call.body as { decided?: true }).decided) return { status: 409, body: { error: 'to-decide', detail: '', needs: NEEDS } }
    return accepts('conv-9')(call, host)
  }
  const both = async (answer: Answers): Promise<IntentHost> => {
    const host = intentHost(read({}, 'v1'), answer)
    render(<><KeptAgreements /><div data-testid="strip"><SpecPanel projectId="p1" specId={7} conversationId="conv-1" /></div><div data-testid="document"><SpecPanel projectId="p1" specId={7} /></div></>)
    await waitFor(() => expect(screen.getAllByTestId('spec-intent-card')).toHaveLength(2))
    return host
  }

  it('asks once, where they pressed, and nothing is left to answer once it has gone', async () => {
    const limits: unknown[] = [], host = await both(asks(limits))
    press(within(screen.getByTestId('document')).getByTestId('spec-intent-alone'))
    const dialog = await screen.findByTestId('spec-launch-dialog')
    await wait(60)
    expect(screen.getAllByTestId('spec-launch-dialog')).toHaveLength(1)
    fireEvent.change(within(dialog).getByTestId('spec-rule-minutes'), { target: { value: '30' } })
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(screen.queryByTestId('spec-launch-dialog')).not.toBeInTheDocument())
    await wait(60)
    expect(screen.queryByTestId('spec-launch-dialog')).not.toBeInTheDocument()
    expect(limits).toEqual([{ minutes: 30, spendUsd: null }])
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v1' }, { then: 'alone', seen: 'v1', decided: true }])
  })
})

describe('what there is to be careful with', () => {
  const LONG = ['One', 'Two', 'Three'].map((text) => `${text} ${'thing to be careful with '.repeat(9)}`)
  /** A foot as tall as its warnings, in a panel that shows 400 px. */
  const measured = (each: number): void => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return (this.matches('footer') ? 60 : 0) + this.querySelectorAll('[data-testid="spec-intent-careful"] li').length * each })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  }
  const inPanel = async (record: Partial<SpecRecord>): Promise<IntentHost> => {
    const host = intentHost(read(record, 'v1'), accepts())
    render(<div style={{ overflowY: 'auto' }} data-testid="scroller"><KeptAgreements /><SpecPanel projectId="p1" specId={7} conversationId="conv-1" /></div>)
    await screen.findByTestId('spec-intent-card')
    return host
  }

  it('is beside what they press while it fits, and that much is kept free under what comes into view', async () => {
    measured(40)
    await inPanel({ careful: LONG })
    expect(within(screen.getByTestId('spec-intent-gesture')).getByTestId('spec-intent-careful').children).toHaveLength(3)
    expect(screen.getByTestId('scroller').style.getPropertyValue('--foot')).toBe('188px')
  })

  it('goes right above when it would cover half of what they see, and is shown to them before the first yes', async () => {
    measured(90)
    const host = await inPanel({ careful: LONG }), foot = screen.getByTestId('spec-intent-gesture')
    expect(within(foot).queryByTestId('spec-intent-careful')).not.toBeInTheDocument()
    expect(screen.getByTestId('spec-intent-careful').children).toHaveLength(3)
    expect(within(foot).getByTestId('spec-intent-careful-above')).toHaveTextContent('3 things to be careful with, right above')
    person.see(false, '[data-testid="spec-intent-careful"]')
    press('spec-intent-build'); await settled()
    expect(agreed(host)).toEqual([])
    expect(screen.getByTestId('spec-intent-careful').contains(document.activeElement)).toBe(true)
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toHaveLength(1))
  })
})

describe('how much of it is drawn', () => {
  it('nothing, while the agent writes its answer beside it, and one field with each key', async () => {
    const { Profiler, useState } = await import('react')
    let grows: (length: number) => void = () => undefined, drawn = 0
    intentHost(read(criteria((at) => `Thing ${at} is true.`), 'v1'))
    const panel = <Profiler id="card" onRender={() => { drawn += 1 }}><SpecPanel projectId="p1" specId={7} conversationId="conv-1" turnRunning /></Profiler>
    const Mission = () => { const [length, set] = useState(0); grows = set; return <><p>{'.'.repeat(length)}</p>{panel}</> }
    render(<Mission />)
    await screen.findByTestId('spec-intent-card'); await settled()
    const before = drawn
    for (let length = 1; length <= 20; length += 1) act(() => grows(length))
    expect(drawn - before).toBe(0)
  })
})
