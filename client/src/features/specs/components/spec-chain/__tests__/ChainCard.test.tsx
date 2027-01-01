import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))

import { OPEN_MISSION_EVENT } from '../../../../../lib/mission-events'
import { specChainsStore } from '../../../lib/spec-chains-store'
import { specStandingStore } from '../../../lib/spec-standing-store'
import { specSummariesStore } from '../../../lib/spec-summaries-store'
import type { SpecChain, SpecSummary } from '../../../lib/spec-record'
import { AddToChainDialog } from '../AddToChainDialog'
import { ChainCard } from '../ChainCard'
import { ChainChip } from '../ChainChip'
import { chainRules } from '../ChainLaunchDialog'
import { chainOf, fakeChainServer, member, RULES, type Call } from './chain-fixtures'

let chains: SpecChain[]
let opened: string[]
const hearOpen = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener
const card = (chain: SpecChain, onOpenSpec = vi.fn()) => { chains = [chain]; const server = fakeChainServer(() => chains); render(<ChainCard projectId="p1" chain={chain} onOpenSpec={onOpenSpec} />); return { ...server, onOpenSpec } }
const menu = async (trigger: string, item: string): Promise<void> => { fireEvent.click(screen.getByTestId(trigger)); fireEvent.click(await screen.findByTestId(item)) }
const last = (calls: Call[]): Call | undefined => calls[calls.length - 1]

beforeEach(() => { specChainsStore.reset(); specSummariesStore.reset(); specStandingStore.reset(); notifyError.mockReset(); opened = []; chains = []; window.addEventListener(OPEN_MISSION_EVENT, hearOpen) })
afterEach(() => { window.removeEventListener(OPEN_MISSION_EVENT, hearOpen) })

describe('a chain, as it is shown', () => {
  it('says its name, where it stands, how far it is and each Spec in order', () => {
    card(chainOf({ state: 'running', standing: 'working', done: 1, current: 12, branch: 'feat/milestone-1', prUrl: 'https://example.test/pr/7',
      members: [member(11, 'closed', { title: 'Export customers', finished: true, criteria: { total: 2, proven: 2 } }), member(12, 'building', { title: 'Import customers', mode: 'alone', conversationId: 'conv-12', criteria: { total: 3, proven: 1 } }), member(13, 'saved', { title: 'Merge duplicates', waitsFor: 12 })] }))
    expect(screen.getByTestId('chain-name')).toHaveTextContent('Milestone 1')
    expect(screen.getByTestId('chain-standing')).toHaveTextContent('Working')
    expect(screen.getByTestId('chain-progress')).toHaveTextContent('1/3 finished')
    expect(screen.getByTestId('chain-note')).toHaveTextContent('feat/milestone-1')
    expect(screen.getByTestId('chain-pr')).toHaveTextContent('Pull request')
    const rows = screen.getAllByTestId('chain-member')
    expect(rows.map((row) => [row.getAttribute('data-spec-id'), row.getAttribute('data-spec-state')])).toEqual([['11', 'closed'], ['12', 'building'], ['13', 'saved']])
    expect(rows[1]).toHaveTextContent('1/3 shown')
    expect(rows[2]).toHaveTextContent('Waits for #12')
    // What is being built or was built keeps its place: only what has not started can move.
    expect(within(rows[0]!).queryByTestId('chain-member-more-11')).toBeNull()
    expect(within(rows[1]!).queryByTestId('chain-member-more-12')).toBeNull()
    expect(within(rows[2]!).getByTestId('chain-member-more-13')).toBeInTheDocument()
    expect(screen.getByTestId('chain-hold')).toBeInTheDocument()
    expect(screen.queryByTestId('chain-launch')).toBeNull()
  })

  it('says that its next steps are being written, while one of its Specs has what comes after it asked for', async () => {
    const chain = chainOf({ state: 'running', standing: 'working', current: 11, members: [member(11, 'building'), member(12, 'intent')] }), summary = (rest?: object) => ({ id: 11, state: 'building', ...(rest ? { rest } : {}) }) as unknown as SpecSummary
    card(chain)
    await act(() => specSummariesStore.ensure('p1'))
    expect(screen.queryByTestId('chain-rest')).not.toBeInTheDocument()
    act(() => specSummariesStore.apply('p1', summary({ state: 'writing' })))
    expect(screen.getByTestId('chain-rest')).toHaveTextContent('The next steps are being written.')
    act(() => specSummariesStore.apply('p1', summary()))
    expect(screen.queryByTestId('chain-rest')).not.toBeInTheDocument()
  })

  it('says what the Spec it is at waits for: nothing of it goes on meanwhile', () => {
    card(chainOf({ state: 'running', standing: 'working', current: 11, members: [member(11, 'building', { mode: 'alone', standing: 'paused-signin' }), member(12, 'saved', { waitsFor: 11 })] }))
    expect(screen.getByTestId('chain-standing')).toHaveTextContent('Paused: sign-in needed')
    expect(screen.getByTestId('chain-hold')).toBeInTheDocument()
  })

  it('has every Intent of a plan settled at once, says how far it is, and what each Spec got', async () => {
    const intents = [member(11, 'intent'), member(12, 'intent')]
    const { calls } = card(chainOf({ standing: 'plan', members: intents }))
    fireEvent.click(screen.getByTestId('chain-auto-check'))
    await waitFor(() => expect(last(calls)).toMatchObject({ method: 'POST', path: '/spec-chains/K1/auto-check' }))
  })
  it('shows Auto Check going through the plan, with a way to stop it, and how it ended', async () => {
    const saved = member(11, 'saved', { autoCheck: { state: 'saved', pass: 2, maxPasses: 4, settled: { accepted: 3, reworded: 1, delegated: 2 } } })
    const running = chainOf({ standing: 'plan', autoCheck: { state: 'running', startedAt: '', total: 2, done: 1, current: 12, left: [] }, members: [saved, member(12, 'intent', { autoCheck: { state: 'running', pass: 3, maxPasses: 4, settled: {} } })] })
    const { calls } = card(running)
    expect(screen.getByTestId('chain-auto-check-status')).toHaveTextContent('Auto Check · Spec 2 of 2 · #12 · pass 3 of 4')
    expect(screen.queryByTestId('chain-auto-check')).toBeNull()
    expect(screen.getByTestId('chain-member-auto-check')).toHaveTextContent('Auto Check · 2 passes · 1 criterion reworded · 2 questions left to the agent')
    fireEvent.click(screen.getByTestId('chain-auto-check-stop'))
    await waitFor(() => expect(last(calls)).toMatchObject({ path: '/spec-chains/K1/auto-check/stop' }))
  })
  it('names the Intents Auto Check left for the person', () => {
    card(chainOf({ standing: 'plan', autoCheck: { state: 'done', startedAt: '', total: 2, done: 2, left: [12] }, members: [member(11, 'saved'), member(12, 'intent', { autoCheck: { state: 'needs-you', pass: 4, maxPasses: 4, reason: 'passes', settled: {} } })] }))
    expect(screen.getByTestId('chain-auto-check-status')).toHaveTextContent('Auto Check went through the whole plan. 1 Intent is left for you: #12.')
    expect(screen.getByTestId('chain-member-auto-check')).toHaveTextContent('Needs you')
  })

  it('says whose turn it is when that one still needs something from them', () => {
    const { onOpenSpec } = card(chainOf({ state: 'running', standing: 'asks', done: 1, current: 12, members: [member(11, 'delivered', { finished: true }), member(12, 'intent'), member(13, 'saved')] }))
    expect(screen.getByTestId('chain-standing')).toHaveTextContent('Needs your answer')
    expect(screen.getByTestId('chain-note')).toHaveTextContent('It is the turn of #12, and it needs something from you before it is built.')
    fireEvent.click(within(screen.getAllByTestId('chain-member')[1]!).getByRole('button', { name: 'Open #12' }))
    expect(onOpenSpec).toHaveBeenCalledWith(12)
  })

  it('says which of the later ones ask something, that they may answer before its turn', () => {
    card(chainOf({ state: 'running', standing: 'working', current: 11, members: [member(11, 'building'), member(12, 'intent', { asks: 1 }), member(13, 'intent')] }))
    expect(screen.getAllByTestId('chain-member').map((row) => within(row).queryByTestId('chain-member-line')?.textContent ?? null)).toEqual([null, 'One question waits for you', null])
  })

  it('names what waits for the person: a Spec that stopped, or why Specrails held it', () => {
    const { unmount } = render(<ChainCard projectId="p1" chain={chainOf({ state: 'running', standing: 'stopped', current: 12, members: [member(11, 'closed', { finished: true }), member(12, 'stopped', { stop: { rule: 'budget', reason: 'r', at: '' } }), member(13, 'saved', { waitsFor: 12 })] })} />)
    expect(screen.getByTestId('chain-note')).toHaveTextContent('#12 stopped. The Specs behind it wait until it goes on.')
    expect(screen.getAllByTestId('chain-member')[1]).toHaveTextContent('Stopped by: Limit')
    unmount()
    render(<ChainCard projectId="p1" chain={chainOf({ state: 'held', standing: 'held', heldReason: 'Spec #11 could not be started: no checkout.' })} />)
    expect(screen.getByTestId('chain-note')).toHaveTextContent('Specrails held it: Spec #11 could not be started: no checkout.')
    expect(screen.getByTestId('chain-launch-again')).toBeInTheDocument()
    // What refused to start it is told in the app's words, when it is one of those that it knows.
    cleanup()
    const heldStart = { spec: 11, reason: 'Could not cut an isolated worktree.', code: 'repository_has_no_commits' }
    render(<ChainCard projectId="p1" chain={chainOf({ state: 'held', standing: 'held', heldReason: `Spec #11 could not be started: ${heldStart.reason}`, heldStart })} />)
    expect(screen.getByTestId('chain-note')).toHaveTextContent('Specrails held it: #11 could not start. This project’s repository has no commits yet. Make the first one, and build it again.')
    // The Spec that held it was deleted, and the other one is finished: nothing of it is left to launch.
    cleanup()
    render(<ChainCard projectId="p1" chain={chainOf({ state: 'held', standing: 'done', heldReason: 'Spec #11 could not be started: no checkout.', branch: 'chain/k1', members: [member(12, 'delivered')] })} />)
    expect(screen.queryByTestId('chain-launch-again')).not.toBeInTheDocument()
    expect(screen.getByTestId('chain-note')).not.toHaveTextContent('Specrails held it')
  })

  it('a chain whose pull request was closed offers to launch it again or give it up, and asks before giving it up', async () => {
    const closed = chainOf({ state: 'held', standing: 'stopped', heldReason: 'prClosed', current: 11, members: [member(11, 'stopped', { stop: { rule: 'prClosed', reason: 'closed', at: '' } }), member(12, 'stopped', { stop: { rule: 'prClosed', reason: 'closed', at: '' } })] })
    const { calls } = card(closed)
    expect(screen.getByTestId('chain-standing')).toHaveTextContent('Stopped · Pull request closed')
    expect(screen.getByTestId('chain-note')).toHaveTextContent('Its pull request was closed without being merged.')
    expect(screen.getByTestId('chain-launch-again')).toHaveTextContent('Launch the chain again')
    fireEvent.click(screen.getByTestId('chain-discard'))
    expect(calls).toEqual([])
    fireEvent.click(await screen.findByTestId('chain-discard-confirm'))
    await waitFor(() => expect(last(calls)).toMatchObject({ method: 'POST', path: '/spec-chains/K1/discard' }))
  })

  it('shows a delivered Spec as its rail stands: still watching its checks is not done', () => {
    render(<ChainCard projectId="p1" chain={chainOf({ state: 'running', standing: 'checks', current: 11, members: [member(11, 'delivered', { mode: 'alone', standing: 'watching-ci' }), member(12, 'saved', { waitsFor: 11 })] })} />)
    const first = screen.getAllByTestId('chain-member')[0]!
    expect(first).toHaveTextContent('Watching the checks')
    expect(first).not.toHaveTextContent('Delivered')
  })

  it('offers to merge the pull request its Specs share once every one finished, and says why not yet', async () => {
    const URL_ = 'https://github.com/acme/app/pull/9'
    const pr = (state: string) => ({ url: URL_, number: 9, state, draft: true, headSha: 'a'.repeat(40), base: 'main' })
    let merge: unknown = { state: 'waiting', reason: 'conflict', chain: 'K1', pullRequests: [pr('conflict')] }
    const done = chainOf({ state: 'running', standing: 'done', done: 2, prUrl: URL_, members: [member(11, 'delivered', { finished: true }), member(12, 'delivered', { finished: true })] })
    chains = [done]
    const { calls } = fakeChainServer(() => chains, (call) => {
      if (call.path !== '/spec-chains/K1/merge') return undefined
      if (call.method === 'GET') return { body: { merge } }
      return { body: { merged: [URL_], queued: [], closed: [11, 12], merge: { state: 'merged', pullRequests: [pr('merged')] } } }
    })
    const { unmount } = render(<ChainCard projectId="p1" chain={done} />)
    const row = await screen.findByTestId('spec-merge')
    expect(row).toHaveTextContent('#9 cannot be merged yet')
    expect(row).toHaveTextContent('It conflicts with main.')
    expect(within(row).getByTestId('spec-merge-action')).toBeDisabled()
    unmount()
    merge = { state: 'ready', chain: 'K1', pullRequests: [pr('ready')] }
    render(<ChainCard projectId="p1" chain={done} />)
    fireEvent.click(within(await screen.findByTestId('spec-merge')).getByTestId('spec-merge-action'))
    fireEvent.click(within(await screen.findByTestId('spec-merge-confirm')).getByRole('button', { name: 'Merge' }))
    await waitFor(() => expect(calls).toContainEqual({ method: 'POST', path: '/spec-chains/K1/merge', body: {} }))
  })

  it('offers it too where there is no remote: the branch its Specs share', async () => {
    const done = chainOf({ state: 'done', standing: 'done', done: 2, branch: 'feat/11-12', members: [member(11, 'delivered', { finished: true }), member(12, 'delivered', { finished: true })] })
    chains = [done]
    fakeChainServer(() => chains, (call) => call.path === '/spec-chains/K1/merge'
      ? { body: { merge: { state: 'ready', chain: 'K1', pullRequests: [], branches: [{ repositoryId: 'app', repository: 'shop', branch: 'feat/11-12', base: 'main', state: 'ready', headSha: 'a'.repeat(40), files: [] }],
        toFillIn: [{ spec: 12, id: 'D3', text: 'The address of the shop is empty.' }] } } } : undefined)
    render(<ChainCard projectId="p1" chain={done} />)
    const row = await screen.findByTestId('spec-merge')
    expect(row).toHaveTextContent('feat/11-12 can be merged into main')
    // What any of its Specs still has empty goes in with it: it is named here and in the question, and holds nothing back.
    expect(within(row).getByTestId('spec-merge-fill-in')).toHaveTextContent('The address of the shop is empty.')
    fireEvent.click(within(row).getByTestId('spec-merge-action'))
    expect(within(await screen.findByTestId('spec-merge-confirm')).getByTestId('spec-merge-fill-in')).toHaveTextContent('The address of the shop is empty.')
  })

  it('offers no merge while a Spec of it is still being built or watched', () => {
    fakeChainServer(() => [])
    render(<ChainCard projectId="p1" chain={chainOf({ state: 'running', standing: 'checks', current: 11, prUrl: 'https://github.com/acme/app/pull/9', members: [member(11, 'delivered', { standing: 'watching-ci' }), member(12, 'saved', { waitsFor: 11 })] })} />)
    expect(screen.queryByTestId('spec-merge')).not.toBeInTheDocument()
  })

  it('offers nothing once every Spec finished, even before Specrails closes the chain', () => {
    render(<ChainCard projectId="p1" chain={chainOf({ state: 'running', standing: 'done', done: 2, members: [member(11, 'delivered', { finished: true }), member(12, 'delivered', { finished: true })] })} />)
    expect(screen.queryByTestId('chain-hold')).not.toBeInTheDocument()
    expect(screen.queryByTestId('chain-more')).not.toBeInTheDocument()
  })

  it('says what holding does, and keeps a discarded Spec quiet', () => {
    render(<ChainCard projectId="p1" chain={chainOf({ state: 'held', standing: 'held', current: 12, members: [member(11, 'discarded', { criteria: { total: 2, proven: 0 } }), member(12, 'building', { mode: 'alone', criteria: { total: 2, proven: 1 } })] })} />)
    expect(screen.getByTestId('chain-note')).toHaveTextContent('Nothing new starts until it is launched again. A Spec already at work goes on.')
    const [discarded, working] = screen.getAllByTestId('chain-member')
    expect(discarded).not.toHaveTextContent('0/2')
    expect(working).toHaveTextContent('1/2')
  })

  it('is launched only once every Spec is saved, with the same rules for all of them', async () => {
    const plan = card(chainOf({ standing: 'plan', total: 2, members: [member(11, 'saved'), member(12, 'intent')] }))
    expect(screen.getByTestId('chain-launch')).toBeDisabled()
    expect(screen.getByTestId('chain-note')).toHaveTextContent('1 Intent is not saved yet.')
    // A plan has nothing finished to count: it says how many Specs it holds.
    expect(screen.getByTestId('chain-progress')).toHaveTextContent('2 Specs')
    expect(plan.calls).toEqual([])
  })

  it('says that it is being started from the moment it is launched, on it and on its first Spec', () => {
    card(chainOf({ starting: 'alone' }))
    expect(screen.getByTestId('chain-standing')).toHaveTextContent('Starting')
    expect(screen.getByTestId('chain-standing')).toHaveAttribute('data-run-state', 'working')
    expect(screen.getByTestId('chain-launch')).toBeDisabled()
    const [first, second] = screen.getAllByTestId('chain-member')
    expect(first).toHaveTextContent('Starting')
    expect(second).not.toHaveTextContent('Starting')
  })

  it('opens the launch dialog on the project\'s rules and sends what the person changed', async () => {
    // Planned by a mission on Codex: that agent builds its Specs unless the person picks another.
    const { calls } = card(chainOf({ builtBy: { provider: 'codex', model: 'gpt-5', effort: 'high' } }))
    fireEvent.click(screen.getByTestId('chain-launch'))
    const dialog = await screen.findByTestId('chain-launch-dialog')
    expect(dialog).toHaveTextContent('The agent builds each Spec alone, one after another')
    expect(within(dialog).getByTestId('chain-launch-engine')).toHaveTextContent('Who builds its Specs')
    expect(within(dialog).getByTestId('agent-runtime-selector')).toBeInTheDocument()
    const minutes = await within(dialog).findByTestId('spec-rule-minutes')
    fireEvent.change(minutes, { target: { value: '20' } })
    await waitFor(() => expect(screen.getByTestId('chain-launch-confirm')).toBeEnabled())
    fireEvent.click(screen.getByTestId('chain-launch-confirm'))
    await waitFor(() => expect(last(calls)).toMatchObject({ method: 'POST', path: '/spec-chains/K1/launch' }))
    // A rule that says what the project says goes back to the project's; the one that moved is set.
    expect(last(calls)!.body).toEqual({ rules: { budget: { minutes: 20, spendUsd: null }, machine: null, keepTheBar: null, personOnly: null, noProgress: null, specrailsFailure: null }, engine: { provider: 'codex', model: 'gpt-5', effort: 'high' } })
    await waitFor(() => expect(screen.queryByTestId('chain-launch-dialog')).toBeNull())
    expect(chainRules(RULES, RULES)).toEqual({ budget: null, machine: null, keepTheBar: null, personOnly: null, noProgress: null, specrailsFailure: null })
  })

  it('is held, launched again, renamed and dissolved', async () => {
    const running = card(chainOf({ state: 'running', standing: 'working' }))
    fireEvent.click(screen.getByTestId('chain-hold'))
    await waitFor(() => expect(last(running.calls)).toMatchObject({ method: 'POST', path: '/spec-chains/K1/hold' }))
  })

  it('launches a held chain again without asking for the rules, renames it and dissolves it', async () => {
    const { calls } = card(chainOf({ state: 'held', standing: 'held' }))
    fireEvent.click(screen.getByTestId('chain-launch-again'))
    await waitFor(() => expect(last(calls)).toEqual({ method: 'POST', path: '/spec-chains/K1/launch', body: {} }))
    await menu('chain-more', 'chain-action-rename')
    const name = await screen.findByTestId('chain-rename-name')
    expect(screen.getByTestId('chain-rename-confirm')).toBeDisabled()
    fireEvent.change(name, { target: { value: '  First milestone ' } })
    fireEvent.click(screen.getByTestId('chain-rename-confirm'))
    await waitFor(() => expect(last(calls)).toEqual({ method: 'PUT', path: '/spec-chains/K1', body: { name: 'First milestone' } }))
    await menu('chain-more', 'chain-action-dissolve')
    fireEvent.click(await screen.findByTestId('chain-dissolve-confirm'))
    await waitFor(() => expect(last(calls)).toMatchObject({ method: 'DELETE', path: '/spec-chains/K1' }))
  })

  it('changes the order of what has not started, and takes a Spec out', async () => {
    const { calls } = card(chainOf({ state: 'running', standing: 'working', current: 11, members: [member(11, 'building'), member(12, 'saved', { waitsFor: 11 }), member(13, 'saved', { waitsFor: 11 })] }))
    await menu('chain-member-more-13', 'chain-member-up-13')
    await waitFor(() => expect(last(calls)).toEqual({ method: 'PUT', path: '/spec-chains/K1', body: { specs: [11, 13, 12] } }))
    await menu('chain-member-more-12', 'chain-member-out-12')
    await waitFor(() => expect(last(calls)).toEqual({ method: 'PUT', path: '/spec-chains/K1', body: { specs: [11, 13] } }))
    // Nothing goes above what has started, and the last one cannot go further down.
    fireEvent.click(screen.getByTestId('chain-member-more-12'))
    expect(await screen.findByTestId('chain-member-up-12')).toHaveAttribute('aria-disabled', 'true')
  })

  it('opens a Spec in its own conversation, or as a document when it has none', () => {
    const { onOpenSpec } = card(chainOf({ members: [member(11, 'building', { conversationId: 'conv-11' }), member(12, 'saved')] }))
    fireEvent.click(screen.getByRole('button', { name: 'Open #11' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open #12' }))
    expect(opened).toEqual(['conv-11'])
    expect(onOpenSpec).toHaveBeenCalledWith(12)
  })

  it('tells a refusal with its reason', async () => {
    chains = [chainOf({ state: 'running', standing: 'working' })]
    fakeChainServer(() => chains, () => ({ status: 409, body: { error: 'invalid-state', detail: 'Only a chain that is running can be held' } }))
    render(<ChainCard projectId="p1" chain={chains[0]!} />)
    fireEvent.click(screen.getByTestId('chain-hold'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That could not be done', expect.objectContaining({ detail: 'Only a chain that is running can be held' })))
  })
})

describe('a chain in a repository where nobody has committed anything', () => {
  /** Of its Specs, the second one is built in another repository, which has its commits. */
  const bareHost = (chain: SpecChain, hasFiles = false) => {
    const committed: string[] = []
    chains = [chain]
    const { calls } = fakeChainServer(() => chains, ({ method, path }) => {
      const made = /^\/repositories\/(\w+)\/git\/initial-commit$/.exec(path)?.[1]
      if (made) { committed.push(made); return { status: 201, body: { sha: 'a'.repeat(40) } } }
      const id = /^\/tickets\/(\d+)\/build\/state$/.exec(path)?.[1]
      if (method !== 'GET' || !id) return undefined
      return { body: { record: { id: Number(id), state: 'saved' }, summary: { id: Number(id), state: 'saved' }, ...(id !== '12' && !committed.length ? { noCommits: [{ id: 'r1', name: 'web', hasFiles }] } : {}) } }
    })
    render(<ChainCard projectId="p1" chain={chain} />)
    return { calls, committed }
  }

  it('says it before it is launched, with the button that makes the first one', async () => {
    const { calls, committed } = bareHost(chainOf())
    fireEvent.click(screen.getByTestId('chain-launch'))
    const dialog = await screen.findByTestId('chain-launch-dialog')
    expect(await within(dialog).findByTestId('chain-cannot-build')).toHaveTextContent('There is no commit yet in web, and a build starts from one.')
    await within(dialog).findByTestId('spec-rule-minutes')
    expect(screen.getByTestId('chain-launch-confirm')).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make the first commit' }))
    await waitFor(() => expect(within(dialog).queryByTestId('chain-cannot-build')).toBeNull())
    expect(committed).toEqual(['r1'])
    await waitFor(() => expect(screen.getByTestId('chain-launch-confirm')).toBeEnabled())
    fireEvent.click(screen.getByTestId('chain-launch-confirm'))
    await waitFor(() => expect(last(calls)).toMatchObject({ path: '/spec-chains/K1/launch' }))
  })

  it('held for it, the commit is made where it says so, and then it can be launched again', async () => {
    const heldStart = { spec: 11, reason: 'Could not cut an isolated worktree.', code: 'repository_has_no_commits' }
    const { calls } = bareHost(chainOf({ state: 'held', standing: 'held', heldReason: `Spec #11 could not be started: ${heldStart.reason}`, heldStart }), true)
    const note = () => screen.getByTestId('chain-note')
    await waitFor(() => expect(note()).toHaveTextContent('Specrails held it: There is no commit yet in web, and a build starts from one. An empty one leaves out the files in its folder'))
    expect(screen.getByTestId('chain-launch-again')).toBeDisabled()
    fireEvent.click(within(note()).getByRole('button', { name: 'Make an empty one' }))
    await waitFor(() => expect(note()).toHaveTextContent('Nothing new starts until it is launched again.'))
    expect(note()).not.toHaveTextContent('Specrails held it')
    fireEvent.click(screen.getByTestId('chain-launch-again'))
    await waitFor(() => expect(last(calls)).toMatchObject({ path: '/spec-chains/K1/launch' }))
  })
})

describe('a chain launched while a spending limit is used up', () => {
  it('says the limit and what to do about it, and keeps the dialog open', async () => {
    const detail = "Today's spend of $20.00 has reached the project's daily limit of $20.00."
    const action = 'Raise or clear the project daily limit (in Analytics), or wait for the daily reset.'
    chains = [chainOf()]
    fakeChainServer(() => chains, (call) => call.path === '/spec-chains/K1/launch' ? { status: 409, body: { error: 'daily_budget_exceeded', detail, action, scope: 'project', budgetUsd: 20, spentUsd: 20, resetsAt: null } } : undefined)
    render(<ChainCard projectId="p1" chain={chains[0]!} />)
    fireEvent.click(screen.getByTestId('chain-launch'))
    await screen.findByTestId('chain-launch-dialog')
    await within(screen.getByTestId('chain-launch-dialog')).findByTestId('spec-rule-minutes')
    fireEvent.click(screen.getByTestId('chain-launch-confirm'))
    // Worded from the limit's own figures (so it reads in the person's language), with a way to change it.
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('A spending limit is used up', expect.objectContaining({
      detail: 'Project daily limit ($20.00): $20.00 spent. Raise or clear it, or wait for it to reset.',
      action: expect.objectContaining({ label: 'Change the limit' }),
    })))
    expect(screen.getByTestId('chain-launch-dialog')).toBeInTheDocument()
  })

  it('names an app-wide weekly limit, and when it resets', async () => {
    chains = [chainOf()]
    fakeChainServer(() => chains, (call) => call.path === '/spec-chains/K1/launch' ? { status: 409, body: { error: 'daily_budget_exceeded', scope: 'app', period: 'week', budgetUsd: 50, spentUsd: 51.2, resetsAt: '2026-12-21T00:00:00.000Z', detail: 'x', action: 'y' } } : undefined)
    render(<ChainCard projectId="p1" chain={chains[0]!} />)
    fireEvent.click(screen.getByTestId('chain-launch'))
    await screen.findByTestId('chain-launch-dialog')
    await within(screen.getByTestId('chain-launch-dialog')).findByTestId('spec-rule-minutes')
    fireEvent.click(screen.getByTestId('chain-launch-confirm'))
    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    const detail = String((notifyError.mock.calls.at(-1)![1] as { detail: string }).detail)
    expect(detail).toMatch(/^App-wide weekly limit \(\$50\.00\): \$51\.20 spent\. Raise or clear it, or wait until .+\.$/)
  })
})

describe('a Spec and its chain', () => {
  it('shows its place wherever the Spec is shown at a glance, and nothing when it is in no chain', async () => {
    chains = [chainOf({ state: 'running', standing: 'working', members: [member(11, 'building'), member(12, 'saved', { waitsFor: 11 })] })]
    fakeChainServer(() => chains)
    render(<><ChainChip projectId="p1" specId={12} /><ChainChip projectId="p1" specId={99} /></>)
    const chip = await screen.findByTestId('spec-chain-chip')
    expect(chip).toHaveTextContent('Milestone 1')
    expect(chip).toHaveTextContent('2/2')
    expect(chip).toHaveAttribute('title', 'Milestone 1 · 2/2 · Waits for #11')
    expect(screen.getAllByTestId('spec-chain-chip')).toHaveLength(1)
    // Where there is no room for the name, the place alone is shown and the name is still read out.
    render(<ChainChip projectId="p1" specId={11} compact />)
    const compact = screen.getAllByTestId('spec-chain-chip')[1]!
    expect(compact).toHaveTextContent('1/2')
    expect(compact.querySelector('.sr-only')).toHaveTextContent('Milestone 1')
  })

  it('joins the end of a chain that exists, or starts a new one named by the person', async () => {
    chains = [chainOf({ members: [member(11, 'saved'), member(12, 'saved')] }), chainOf({ id: 'K2', name: 'Finished', state: 'done', standing: 'done' })]
    const { calls } = fakeChainServer(() => chains)
    const onOpenChange = vi.fn()
    const { rerender } = render(<AddToChainDialog open onOpenChange={onOpenChange} projectId="p1" specId={20} specState="saved" />)
    const target = await screen.findByTestId('chain-add-target')
    // It opens on the first chain there is. A chain that finished takes nothing more.
    await waitFor(() => expect(target).toHaveTextContent('Milestone 1'))
    fireEvent.keyDown(target, { key: 'ArrowDown' })
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Milestone 1', 'New chain'])
    fireEvent.click(screen.getByRole('option', { name: 'Milestone 1' }))
    fireEvent.click(screen.getByTestId('chain-add-confirm'))
    await waitFor(() => expect(last(calls)).toEqual({ method: 'PUT', path: '/spec-chains/K1', body: { specs: [11, 12, 20] } }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    rerender(<AddToChainDialog open onOpenChange={onOpenChange} projectId="p1" specId={21} specState="intent" conversationId="conv-21" />)
    fireEvent.keyDown(screen.getByTestId('chain-add-target'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'New chain' }))
    expect(screen.getByTestId('chain-add-confirm')).toBeDisabled()
    fireEvent.change(await screen.findByTestId('chain-add-name'), { target: { value: ' Milestone 2 ' } })
    fireEvent.click(screen.getByTestId('chain-add-confirm'))
    await waitFor(() => expect(last(calls)).toEqual({ method: 'POST', path: '/spec-chains', body: { name: 'Milestone 2', specs: [21], conversationId: 'conv-21' } }))
  })
})
