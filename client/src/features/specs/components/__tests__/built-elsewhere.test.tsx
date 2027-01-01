import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '../../../../test-utils'

vi.mock('../../../../hooks/useSharedWebSocket', async (original) => ({ ...await original<object>(), useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', () => ({ notifyError }))
const openExternalUrl = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../../../../lib/tauri-shell', () => ({ openExternalUrl, isTauri: () => false }))

import { setActiveProjectId as setApiProject } from '../../../../lib/api'
import { cloudView } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import type { BuildView, Buildable } from '../../../cloud-profiles/lib/types'
import { useSpecChains, useSpecChainsSync } from '../../hooks/useSpecChains'
import { specChainsStore } from '../../lib/spec-chains-store'
import { specStandingStore } from '../../lib/spec-standing-store'
import { specSummariesStore } from '../../lib/spec-summaries-store'
import { clock } from '../intent-card/__tests__/intent-fixtures'
import { SpecElsewhereMark } from '../SpecElsewhereMark'
import { ChainCard } from '../spec-chain/ChainCard'
import { chainOf, fakeChainServer, member } from '../spec-chain/__tests__/chain-fixtures'
import { SpecPanel } from '../spec-panel/SpecPanel'
import { fakeServer, specRecord, standingOf } from '../spec-panel/__tests__/spec-panel-fixtures'

const elsewhere = (item: Buildable, lastSeenAt = new Date().toISOString()): BuildView => ({ projectId: 'p1', item, computer: { id: 'office', name: 'Office', here: false, lastSeenAt } })
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()
const step = { number: 3, of: 7, text: 'Put the total in the cart' }
const building = (...builds: BuildView[]) => cloudView({ builds })
let time: ReturnType<typeof clock>
beforeEach(() => { specStandingStore.reset(); specSummariesStore.reset(); specChainsStore.reset(); vi.clearAllMocks(); setApiProject('p1'); time = clock() })
afterEach(() => { time.reset(); cleanup(); cloudStore.reset(); setApiProject(null); vi.unstubAllGlobals() })

describe('a Spec another computer builds', () => {
  it('says so on its card, and nothing otherwise', () => {
    const { container } = render(<SpecElsewhereMark specId={7} />)
    expect(container).toBeEmptyDOMElement()
    act(() => cloudStore.apply(building(elsewhere({ spec: 7 }))))
    expect(screen.getByTestId('built-elsewhere')).toHaveTextContent('Being built on Office')
    act(() => cloudStore.apply(building({ ...elsewhere({ spec: 7 }), projectId: 'p2' })))
    expect(container).toBeEmptyDOMElement()
  })

  it.each(['stopped', 'delivered'] as const)('%s there, its card and its panel say where it is, and not that it is being built', async (state) => {
    cloudStore.apply(building(elsewhere({ spec: 7 })))
    const record = specRecord({ state, mode: 'alone', ...(state === 'stopped' ? { stop: { rule: 'person' as const, reason: 'The person stopped the build.' } } : {}) })
    fakeServer(() => standingOf(record))
    render(<><SpecElsewhereMark specId={7} /><SpecPanel projectId="p1" specId={7} /></>)
    expect(await screen.findByTestId('built-elsewhere-note')).toHaveTextContent(state === 'stopped' ? 'This Spec is stopped on Office.' : 'This Spec was delivered from Office.')
    await waitFor(() => expect(screen.getAllByTestId('built-elsewhere').map((mark) => mark.textContent)).toEqual(['On Office', 'On Office']))
  })

  it('says how far it is on its card, and when its computer was last seen instead once that is a while ago', () => {
    const progress = { workedMs: 0, spentUsd: null, turns: 0, step }
    cloudStore.apply(building({ ...elsewhere({ spec: 7 }), progress }, elsewhere({ chain: 'K1' })))
    render(<SpecElsewhereMark specId={7} />)
    expect(screen.getByTestId('built-elsewhere')).toHaveTextContent('Being built on Office· 3/7')
    expect(screen.getByTestId('built-elsewhere')).toHaveAttribute('title', 'Being built on Office · Step 3 of 7: Put the total in the cart')
    act(() => cloudStore.apply(building({ ...elsewhere({ spec: 7 }, ago(60)), progress })))
    expect(screen.getByTestId('built-elsewhere')).not.toHaveTextContent('3/7')
    expect(screen.getByTestId('built-elsewhere')).toHaveAttribute('title', 'Being built on Office · Last seen about 1 hour ago')
  })

  it('says in its panel how it goes there, and with nobody at a turn that it waits for the person', async () => {
    cloudStore.apply(building(elsewhere({ spec: 7 })))
    const used = { workedMs: 60_000, spentUsd: 0.5, turns: 1, turnLive: false, held: 'no' as const }
    const record = specRecord({ state: 'building', mode: 'live' })
    let standing = standingOf(record, { usage: { ...used, turnLive: true, workingSince: new Date().toISOString(), step, total: { workedMs: 3_720_000, spentUsd: 2, turns: 3 } } })
    fakeServer(() => standing)
    render(<SpecPanel projectId="p1" specId={7} />)
    const line = await screen.findByTestId('spec-panel-progress')
    expect(line).toHaveTextContent('Step 3 of 7: Put the total in the cart')
    expect(line).toHaveTextContent('1h 2m')
    expect(line).toHaveTextContent('$2.00')
    expect(line).not.toHaveTextContent('Waiting')
    standing = standingOf(record, { usage: used })
    await act(() => specStandingStore.refresh('p1', 7))
    expect(line).toHaveTextContent('Waiting for you on Office')
    standing = standingOf(record, { usage: { ...used, held: 'network' } })
    await act(() => specStandingStore.refresh('p1', 7))
    expect(line).toHaveTextContent('Paused: no connection')
    // Nobody knows what it does now.
    act(() => cloudStore.apply(building(elsewhere({ spec: 7 }, ago(20)))))
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Last seen 20 minutes ago')
    expect(line).not.toHaveTextContent('Paused')
  })

  it('of a computer that is not in the account any more says what it did, and that nobody works on it', async () => {
    const gone = { ...elsewhere({ spec: 7 }), progress: { workedMs: 0, spentUsd: null, turns: 0, step } }
    gone.computer.lastSeenAt = null
    cloudStore.apply(building(gone))
    const usage = { workedMs: 60_000, spentUsd: 0.5, turns: 1, turnLive: true, workingSince: new Date().toISOString(), held: 'no' as const, step, total: { workedMs: 3_720_000, spentUsd: 2, turns: 3 } }
    let standing = standingOf(specRecord({ state: 'building', mode: 'alone' }), { usage, standing: 'working' })
    fakeServer(() => standing)
    render(<><SpecElsewhereMark specId={7} /><SpecPanel projectId="p1" specId={7} /></>)
    // What the window read before that computer left is not said as what it does now.
    const line = await screen.findByTestId('spec-panel-progress')
    expect(line).toHaveTextContent(/^1h 2m\$2\.00$/)
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Paused: no connection')
    for (const mark of screen.getAllByTestId('built-elsewhere')) expect(mark).toHaveAttribute('title', 'Being built on Office')
    standing = standingOf(specRecord({ state: 'building', mode: 'live' }), { usage })
    await act(() => specStandingStore.refresh('p1', 7))
    expect(screen.getByTestId('spec-panel-state')).toHaveTextContent('Being built')
    expect(screen.getByTestId('spec-panel-state').dataset.runState ?? screen.getByTestId('spec-panel-state').querySelector('[data-run-state]')?.getAttribute('data-run-state')).toBe('queued')
  })

  it('built here, its panel says its step, and what the limits count apart from what other computers did', async () => {
    const usage = { workedMs: 60_000, spentUsd: 0.5, turns: 1, turnLive: false, held: 'no' as const, step }
    let standing = standingOf(specRecord({ state: 'building', mode: 'alone' }), { standing: 'working', usage, workspace: { repositories: [] } })
    fakeServer(() => standing)
    render(<SpecPanel projectId="p1" specId={7} />)
    expect((await screen.findByTestId('spec-panel-progress')).textContent).toBe('Step 3 of 7: Put the total in the cart')
    expect(screen.getByTestId('spec-usage')).toHaveTextContent('1m 0s of 4h')
    expect(screen.queryByTestId('spec-usage-total')).toBeNull()
    standing = { ...standing, usage: { ...usage, total: { workedMs: 660_000, spentUsd: 2.5, turns: 4 } } }
    await act(() => specStandingStore.refresh('p1', 7))
    expect(screen.getByTestId('spec-usage')).toHaveTextContent('1m 0s of 4h')
    expect(screen.getByTestId('spec-usage-total')).toHaveTextContent('On all your computers11m 0s$2.50')
  })

  it('is read, not built: one line in place of its actions, and it can be taken over after asking', async () => {
    cloudStore.apply(building(elsewhere({ spec: 7 }, '2026-12-01T10:00:00Z')))
    const { calls } = fakeServer(() => standingOf(specRecord()), (call) => call.path.endsWith('/cloud/takeover') ? { body: { cloud: building() } } : undefined)
    render(<SpecPanel projectId="p1" specId={7} />)
    const note = await screen.findByTestId('built-elsewhere-note')
    expect(note).toHaveTextContent('This Spec is being built on Office.')
    expect(note).toHaveTextContent('That computer was last seen')
    expect(screen.queryByTestId('spec-panel-build')).toBeNull()
    expect(screen.queryByTestId('spec-build-alone')).toBeNull()
    expect(screen.getByText('There is an Export button.')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('take-over'))
    expect(await screen.findByTestId('take-over-dialog')).toHaveTextContent('Here it begins from what was delivered or, if nothing was, from the project’s branch. Work that was not delivered stays there, for you to decide.')
    expect(calls).toEqual([])
    fireEvent.click(screen.getByTestId('take-over-confirm'))
    await waitFor(() => expect(calls).toEqual([{ method: 'POST', path: expect.stringMatching(/\/api\/cloud\/takeover$/) as string, body: { projectId: 'p1', item: { spec: 7 } } }]))
    // It is of this computer now: it builds here as any other.
    expect(await screen.findByTestId('spec-panel-build')).toBeInTheDocument()
    expect(screen.queryByTestId('built-elsewhere-note')).toBeNull()
  })

  it('is not one that is built here in a chain of the other: its panel stays whole', async () => {
    fakeServer(() => standingOf(specRecord()), (call) => call.path.endsWith('/spec-chains') ? { body: { chains: [chainOf({ members: [member(7, 'saved'), member(12, 'saved')] })] } } : undefined)
    cloudStore.apply(building(elsewhere({ chain: 'K1' }), { ...elsewhere({ spec: 7 }), computer: { id: 'here', name: 'This Mac', here: true, lastSeenAt: null } }))
    render(<SpecPanel projectId="p1" specId={7} />)
    expect(await screen.findByTestId('spec-chain-chip')).toBeInTheDocument()
    expect(screen.queryByTestId('built-elsewhere-note')).toBeNull()
    // Once that computer has its turn too, it is taken with its whole chain.
    act(() => cloudStore.apply(building(elsewhere({ chain: 'K1' }), elsewhere({ spec: 7 }))))
    expect(screen.getByTestId('built-elsewhere-note')).toHaveTextContent('The chain K1 is being built on Office.')
  })

  it('asks again for the whole chain when it comes with one that was not known here, and only then takes it', async () => {
    cloudStore.apply(building(elsewhere({ spec: 7 })))
    const comes = [{ spec: 7, title: 'Export', chain: { id: 'K1', name: 'First steps' } }]
    const { calls } = fakeServer(() => standingOf(specRecord()), (call) => !call.path.endsWith('/cloud/takeover') ? undefined
      : 'spec' in (call.body as { item: object }).item ? { status: 409, body: { error: 'more_comes', details: ['Tower'], comes } } : { body: { cloud: building() } })
    render(<SpecPanel projectId="p1" specId={7} />)
    fireEvent.click(await screen.findByTestId('take-over'))
    const dialog = await screen.findByTestId('take-over-dialog')
    expect(dialog).toHaveTextContent('Office stops building it as soon as it finds out.')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByTestId('take-over-confirm'))
    // It is the same question, that now says all that comes and from whom.
    expect(await screen.findByRole('alert')).toHaveTextContent('Spec #7 “Export” is part of a chain (Chain K1 “First steps”), and all of it comes.')
    expect(dialog).toHaveTextContent('Tower stops building the whole chain as soon as it finds out.')
    expect(notifyError).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByTestId('take-over-confirm')).toHaveFocus())
    fireEvent.click(screen.getByTestId('take-over-confirm'))
    expect(await screen.findByTestId('spec-panel-build')).toBeInTheDocument()
    expect(calls.map(({ body }) => (body as { item: object }).item)).toEqual([{ spec: 7 }, { chain: 'K1' }])
  })

  it('takes what the question said, also when more is known of it while it is read', async () => {
    const chains = [chainOf({ state: 'draft', members: [member(7, 'building'), member(12, 'saved')] })]
    cloudStore.apply(building(elsewhere({ spec: 7 })))
    const { calls } = fakeServer(() => standingOf(specRecord()), (call) => call.path.endsWith('/spec-chains') ? { body: { chains } } : call.path.endsWith('/cloud/takeover') ? { status: 409, body: { error: 'cloud-offline' } } : undefined)
    render(<SpecPanel projectId="p1" specId={7} />)
    fireEvent.click(await screen.findByTestId('take-over'))
    act(() => cloudStore.apply(building(elsewhere({ spec: 7 }), elsewhere({ chain: 'K1' }))))
    await waitFor(() => expect(screen.getByTestId('built-elsewhere-note')).toHaveTextContent('The chain K1 is being built on Office.'))
    expect(screen.getByTestId('take-over-dialog')).toHaveTextContent('Office stops building it as soon as it finds out.')
    fireEvent.click(screen.getByTestId('take-over-confirm'))
    await waitFor(() => expect(screen.queryByTestId('take-over-dialog')).toBeNull())
    // Asked now, it is about the chain from the start, although nobody has launched it.
    time.pass(1_000)
    fireEvent.click(screen.getByTestId('take-over'))
    expect(await screen.findByTestId('take-over-dialog')).toHaveTextContent('Office stops building the whole chain')
    fireEvent.click(screen.getByTestId('take-over-confirm'))
    await waitFor(() => expect(calls.map(({ body }) => (body as { item: object }).item)).toEqual([{ spec: 7 }, { chain: 'K1' }]))
  })

  it('of a computer that left says who was building it and what is asked, with nothing to press but to go on here', async () => {
    const usage = { workedMs: 60_000, spentUsd: null, turns: 1, turnLive: false, held: 'no' as const }
    let standing = standingOf(specRecord({ state: 'stopped', mode: 'live', stop: { rule: 'person', reason: 'Not this week.', at: '' }, amendments: [{ id: 'A1', change: 'changed', criterionId: 'C1', before: 'Old words', after: 'New words', reason: 'There is no such button', at: '', by: 'agent', state: 'pending' }] }), { usage })
    fakeServer(() => standing)
    const gone = elsewhere({ spec: 7 }); gone.computer.lastSeenAt = null
    cloudStore.apply(building(gone))
    render(<SpecPanel projectId="p1" specId={7} />)
    // Nobody has said that it left: it is asked there.
    expect(await screen.findByTestId('built-elsewhere-note')).toHaveTextContent('This Spec is stopped on Office.')
    expect(screen.queryByTestId('spec-person-tasks')).toBeNull()

    act(() => cloudStore.apply(cloudView({ builds: [gone], left: ['office'] })))
    const note = screen.getByTestId('built-elsewhere-note'), tasks = screen.getByTestId('spec-person-tasks')
    expect(note).toHaveTextContent(/^Office was building this Spec and is no longer one of your computers\.Continue here…$/)
    expect(screen.getByTestId('built-elsewhere')).toHaveAttribute('title', 'Was being built on Office')
    expect(tasks).toHaveTextContent('The agent asks to change C1')
    expect(tasks).toHaveTextContent('There is no such button')
    expect(tasks).toHaveTextContent('Not this week.')
    expect(tasks.querySelector('button')).toBeNull()
    expect(tasks.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(screen.getByTestId('take-over'))
    const dialog = await screen.findByTestId('take-over-dialog')
    expect(dialog).toHaveTextContent('Here it begins from what Office delivered or, if it delivered nothing, from the project’s branch. The rest will not be here.')
    expect(dialog).not.toHaveTextContent('stops building')

    // Ready to deliver there: its work is not here, so nothing offers to deliver it.
    standing = standingOf(specRecord({ state: 'building', mode: 'live' }), { usage, gaps: [] })
    await act(() => specStandingStore.refresh('p1', 7))
    expect(screen.queryByTestId('spec-person-tasks')).toBeNull()
    expect(screen.getByTestId('built-elsewhere-note')).toBeInTheDocument()
  })

  it.each([['cloud-offline', /no connection/i], ['cloud-slow-down', /^Too much has been asked of Specrails Cloud/]])('a take over that is refused says why, in words (%s)', async (error, words) => {
    cloudStore.apply(building(elsewhere({ spec: 7 })))
    fakeServer(() => standingOf(specRecord()), (call) => call.path.endsWith('/cloud/takeover') ? { status: 409, body: { error, detail: 'SERVER WORDS' } } : undefined)
    render(<SpecPanel projectId="p1" specId={7} />)
    fireEvent.click(await screen.findByTestId('take-over'))
    fireEvent.click(await screen.findByTestId('take-over-confirm'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringMatching(words), expect.objectContaining({ detail: undefined })))
    expect(screen.getByTestId('built-elsewhere-note')).toBeInTheDocument()
  })

  it('shows its history, with nothing in it to press but what to read', async () => {
    cloudStore.apply(building(elsewhere({ spec: 7 })))
    const line = { id: 'one', at: '2026-12-20T10:00:00.000Z', actor: 'person', via: 'app', op: 'saved', changed: [], computer: { id: 'office', name: 'Office' }, kept: false, current: false }
    fakeServer(() => standingOf(specRecord({ state: 'building' })), ({ path }) => path.includes('/history') ? { body: { changes: [line], total: 1, older: 0, unexplained: false, next: null } } : undefined)
    render(<SpecPanel projectId="p1" specId={7} />)
    fireEvent.click(await screen.findByTestId('spec-history-toggle'))
    expect(await screen.findByTestId('spec-history-line')).toHaveTextContent('Saved as a SpecYou · Office')
    expect(screen.queryByTestId('spec-history-clear')).not.toBeInTheDocument()
    act(() => cloudStore.apply(building()))
    expect(screen.getByTestId('spec-history-clear')).toBeInTheDocument()
  })

  it('an Intent is read as text, without its editor', async () => {
    cloudStore.apply(building(elsewhere({ spec: 7 })))
    fakeServer(() => standingOf(specRecord({ state: 'intent', savedAt: undefined })))
    render(<SpecPanel projectId="p1" specId={7} />)
    expect(await screen.findByTestId('built-elsewhere-note')).not.toHaveTextContent('last seen')
    expect(screen.queryByTestId('spec-intent-save')).toBeNull()
    expect(screen.getByText('There is an Export button.')).toBeInTheDocument()
  })
})

describe('a chain another computer builds', () => {
  it('is not said to be working when that computer is not there, or says that its rail waits for it', () => {
    const chain = (standing: 'working' | 'paused-network') => chainOf({ state: 'running', standing: 'working', current: 11, members: [member(11, 'building', { mode: 'alone', standing })] })
    fakeChainServer(() => [])
    const pill = () => screen.getByTestId('chain-standing')
    cloudStore.apply(building(elsewhere({ chain: 'K1' })))
    const { rerender } = render(<ChainCard projectId="p1" chain={chain('working')} onOpenSpec={vi.fn()} />)
    expect(pill()).toHaveTextContent('Working')
    rerender(<ChainCard projectId="p1" chain={chain('paused-network')} onOpenSpec={vi.fn()} />)
    expect(pill()).toHaveTextContent('Paused: no connection')
    const gone = elsewhere({ chain: 'K1' }); gone.computer.lastSeenAt = null
    act(() => cloudStore.apply(building(gone)))
    rerender(<ChainCard projectId="p1" chain={chain('working')} onOpenSpec={vi.fn()} />)
    expect(pill()).toHaveTextContent('Paused: no connection')
    // One of this computer says it the same way.
    act(() => cloudStore.apply(building()))
    expect(pill()).toHaveTextContent('Working')
    rerender(<ChainCard projectId="p1" chain={chain('paused-network')} onOpenSpec={vi.fn()} />)
    expect(pill()).toHaveTextContent('Paused: no connection')
  })

  /** The chain as a window has it: read once, and kept current. */
  function KeptChain() {
    useSpecChainsSync()
    const [chain] = useSpecChains('p1')
    return chain ? <ChainCard projectId="p1" chain={chain} onOpenSpec={vi.fn()} /> : null
  }
  const reads = (): number => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/spec-chains')).length

  it('is working as soon as its computer is seen, also when nothing of the project has changed', async () => {
    let standing: 'working' | 'paused-network' = 'paused-network'
    fakeChainServer(() => [chainOf({ state: 'running', standing: 'working', current: 11, members: [member(11, 'building', { mode: 'alone', standing })] })])
    // The window reads the chains before anybody could ask who is there.
    const unseen = elsewhere({ chain: 'K1' }); unseen.computer.lastSeenAt = null
    cloudStore.apply(building(unseen))
    render(<KeptChain />)
    expect(await screen.findByTestId('chain-standing')).toHaveTextContent('Paused: no connection')
    standing = 'working'
    act(() => cloudStore.apply(building(elsewhere({ chain: 'K1' }))))
    await waitFor(() => expect(screen.getByTestId('chain-standing')).toHaveTextContent('Working'))
    // The same again asks for nothing, nor does what this computer builds.
    const asked = reads(), here = elsewhere({ chain: 'K1' }); here.computer.here = true
    act(() => { cloudStore.apply(structuredClone(cloudStore.get())); cloudStore.apply(building(here)) })
    expect(reads()).toBe(asked)
  })

  it('is read once more when its computer is seen while the first read is on its way', async () => {
    const answers: Array<(standing: 'working' | 'paused-network') => void> = []
    vi.stubGlobal('fetch', vi.fn((url: RequestInfo | URL) => String(url).endsWith('/spec-chains')
      ? new Promise<Response>((resolve) => { answers.push((standing) => resolve(new Response(JSON.stringify({ chains: [chainOf({ state: 'running', standing: 'working', current: 11, members: [member(11, 'building', { mode: 'alone', standing })] })] })))) })
      : Promise.resolve(new Response('{"records":[]}'))))
    const unseen = elsewhere({ chain: 'K1' }); unseen.computer.lastSeenAt = null
    cloudStore.apply(building(unseen))
    render(<KeptChain />)
    await waitFor(() => expect(answers).toHaveLength(1))
    act(() => cloudStore.apply(building(elsewhere({ chain: 'K1' }))))
    await act(async () => answers[0]!('paused-network'))
    await waitFor(() => expect(answers).toHaveLength(2))
    await act(async () => answers[1]!('working'))
    await waitFor(() => expect(screen.getByTestId('chain-standing')).toHaveTextContent('Working'))
  })

  it('of a computer that left says that it was building it, and what does not come', async () => {
    const chain = chainOf({ state: 'running', standing: 'working', current: 11, members: [member(11, 'building', { mode: 'alone', standing: 'working' })] }), gone = elsewhere({ chain: 'K1' })
    fakeChainServer(() => [chain])
    gone.computer.lastSeenAt = null
    cloudStore.apply(cloudView({ builds: [gone], left: ['office'] }))
    render(<ChainCard projectId="p1" chain={chain} onOpenSpec={vi.fn()} />)
    expect(screen.getByTestId('built-elsewhere-note')).toHaveTextContent('Office was building the chain K1 and is no longer one of your computers.')
    fireEvent.click(screen.getByTestId('take-over'))
    const dialog = await screen.findByTestId('take-over-dialog')
    expect(dialog).toHaveTextContent('Here the whole chain goes on from what Office delivered or, if it delivered nothing, from the project’s branch. The rest will not be here.')
    expect(dialog).not.toHaveTextContent('stops building')
  })

  it('offers only to go on with it here', async () => {
    const chain = chainOf({ members: [member(11, 'saved'), member(12, 'saved')] })
    const { calls } = fakeChainServer(() => [chain], (call) => call.path.endsWith('/cloud/takeover') ? { body: { cloud: building() } } : undefined)
    cloudStore.apply(building(elsewhere({ chain: 'K1' })))
    render(<ChainCard projectId="p1" chain={chain} onOpenSpec={vi.fn()} />)
    expect(screen.getByTestId('built-elsewhere-note')).toHaveTextContent('The chain K1 is being built on Office.')
    expect(screen.queryByTestId('chain-launch')).toBeNull()
    expect(screen.queryByTestId('chain-member-more-11')).toBeNull()
    fireEvent.click(screen.getByTestId('take-over'))
    fireEvent.click(await screen.findByTestId('take-over-confirm'))
    await waitFor(() => expect(calls[0]?.body).toEqual({ projectId: 'p1', item: { chain: 'K1' } }))
    expect(await screen.findByTestId('chain-launch')).toBeInTheDocument()
  })
})

describe('a start the shared project refuses', () => {
  const refused = async (body: object) => {
    fakeServer(() => standingOf(specRecord({ state: 'discarded' })), (call) => call.path.endsWith('/restore') ? { status: 409, body } : undefined)
    render(<SpecPanel projectId="p1" specId={7} />)
    fireEvent.click(await screen.findByTestId('spec-restore'))
    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    return notifyError.mock.calls[0] as [string, { detail: string; action?: { label: string; onClick: () => void } }]
  }
  it.each([
    ['cloud-offline', [], /no connection/i],
    ['cloud-not-ready', [], /./],
    ['cloud-slow-down', [], /^Too much has been asked of Specrails Cloud in a short time\. Try again in a moment\.$/],
    ['built-elsewhere', ['Office'], /Office/],
    ['renumbered', ['9'], /#9/],
    ['earlier-work-elsewhere', ['5'], /#5/],
  ])('%s is told in words, not with the server’s', async (error, details, words) => {
    const [, options] = await refused({ error, detail: 'SERVER WORDS', details })
    expect(options.detail).toMatch(words)
    expect(options.detail).not.toContain('SERVER WORDS')
    expect(options.action).toBeUndefined()
  })
  it('offers the pull request that holds the earlier work', async () => {
    const [, options] = await refused({ error: 'earlier-work-elsewhere', detail: '', details: ['5', 'https://github.test/pull/5'] })
    options.action!.onClick()
    expect(openExternalUrl).toHaveBeenCalledWith('https://github.test/pull/5')
  })
})
