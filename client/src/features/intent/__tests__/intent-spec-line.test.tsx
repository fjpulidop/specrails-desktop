import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { IntentSpecLine } from '../components/IntentSpecLine'
import { IntentSpecPill } from '../components/IntentSpecPill'
import { checksStatusLine, requestedCheckRunning, specByRepository, specOpenCount, specStatusLines, type IntentPreHandOffChecks, type IntentSpecHealth, type IntentSpecStatus } from '../lib/intent-api'

const health = (over: Partial<IntentSpecHealth> = {}): IntentSpecHealth => ({
  change: 'dunes', adopted: false,
  files: { changed: 40, explained: 39, unexplained: ['docs/NOTES.md'] },
  decisions: { total: 12, accounted: 10, missing: [{ id: 'D-004', text: 'gates do not save' }, { id: 'D-009', text: 'bats take turns' }] },
  requirements: { added: 6, modified: 2, touched: 8, tagged: 5, untested: [{ id: 'route/gates', name: 'Gates' }, { id: 'route/bats', name: 'Bats' }, { id: 'cart/ride', name: 'Ride' }], unknownTags: 0 },
  ...over,
})
const clean = health({ files: { changed: 4, explained: 4, unexplained: [] }, decisions: { total: 2, accounted: 2, missing: [] }, requirements: { added: 2, modified: 0, touched: 2, tagged: 2, untested: [], unknownTags: 0 } })
const checks = (over: Partial<IntentPreHandOffChecks> = {}): IntentPreHandOffChecks => ({
  verdict: 'failed', summary: '1 of 2 commands failed', step: 'step:game/p1', at: '2026-12-14T10:02:00.000Z', current: true,
  commands: [{ command: 'npm test', ok: true, seconds: 6, failures: [] }, { command: 'npm run test:e2e', ok: false, seconds: 85, failures: ['Error: element(s) not found', 'at smoke.spec.ts:512'] }],
  ...over,
})
const passed = checks({ verdict: 'passed', summary: null, commands: [{ command: 'npm test', ok: true, seconds: 6, failures: [] }, { command: 'npm run typecheck', ok: true, seconds: 1, failures: [] }] })
const status = (over: Partial<IntentSpecStatus> = {}): IntentSpecStatus => ({
  enabled: true, state: 'current', step: { ref: 'step:game/a', state: 'integrated', at: '2026-12-14T10:00:00.000Z' }, syncedAt: '2026-12-14T10:02:00.000Z', health: health(),
  checking: false, checks: null, history: [], ...over,
})
const nothing = status({ enabled: false, state: 'never', step: null, syncedAt: null, health: null })

describe('what the card and the pill say', () => {
  it('the spec: nothing while Specrails does not keep it; its state; what it still misses', () => {
    expect(specStatusLines(null)).toEqual({ headline: null, misses: [], canSync: false })
    expect(specStatusLines(nothing)).toEqual({ headline: null, misses: [], canSync: false })
    expect(specStatusLines(status({ state: 'never', step: null, health: null }))).toEqual({ headline: { key: 'never' }, misses: [], canSync: true })
    expect(specStatusLines(status({ state: 'syncing' }))).toEqual({ headline: { key: 'syncing' }, misses: [], canSync: false })
    expect(specStatusLines(status({ state: 'failed', health: null })).headline).toEqual({ key: 'failed' })
    expect(specStatusLines(status()).misses).toEqual([{ key: 'missUntested', count: 3 }, { key: 'missDecisions', count: 2 }, { key: 'missFiles', count: 1 }])
    expect(specStatusLines(status({ health: clean }))).toEqual({ headline: { key: 'currentTested', values: { tagged: 2, count: 2 } }, misses: [], canSync: true })
    const untraced = health({ requirements: { added: 6, modified: 2, touched: null, tagged: null, untested: [], unknownTags: null } })
    expect(specStatusLines(status({ health: untraced })).headline).toEqual({ key: 'currentRequirements', values: { count: 8 } })
  })

  it('the checks: none ran, running, failed, could not run, passed, passed on files that changed since', () => {
    expect(checksStatusLine(null)).toBeNull()
    expect(checksStatusLine(nothing)).toBeNull()
    expect(checksStatusLine(status({ checking: true, checks: checks() }))).toEqual({ key: 'checksRunning' })
    expect(checksStatusLine(status({ checks: checks() }))).toEqual({ key: 'checksFailed', values: { count: 1, total: 2 } })
    expect(checksStatusLine(status({ checks: checks({ verdict: 'blocked', commands: [] }) }))).toEqual({ key: 'checksBlocked' })
    expect(checksStatusLine(status({ checks: passed }))).toEqual({ key: 'checksPassed', values: { count: 2 } })
    expect(checksStatusLine(status({ checks: { ...passed, current: false } }))).toEqual({ key: 'checksPassedStale', values: { count: 2 } })
    // A pre-hand-off somebody asked for holds the hand-off while it runs; a checkpoint never does.
    const entry = (automatic: boolean) => ({ ref: 'step:game/p9', kind: 'pre-hand-off' as const, state: 'running', at: '', seconds: null, costUsd: null, checks: null, automatic })
    expect(requestedCheckRunning(status({ checking: true, history: [entry(false)] }))).toBe(true)
    expect(requestedCheckRunning(status({ checking: true, history: [entry(true)] }))).toBe(false)
    expect(requestedCheckRunning(status({ checking: false, history: [entry(false)] }))).toBe(false)
    expect(requestedCheckRunning(null)).toBe(false)
    // The pill counts failing commands and what the spec misses.
    expect(specOpenCount(status({ checks: checks() }))).toBe(1 + 6)
    expect(specOpenCount(status({ health: clean, checks: passed }))).toBe(0)
    expect(specOpenCount(nothing)).toBe(0)
  })
})

const TWO = [{ id: 'r-api', name: 'api' }, { id: 'r-web', name: 'web' }]
const multi = (): IntentSpecStatus => status({
  repositories: TWO,
  health: health({ files: { changed: 9, explained: 6, unexplained: ['r-api:docs/NOTES.md', 'r-web:src/legacy.ts', 'README.md'] } }),
  checks: checks({ verdict: 'blocked', uncovered: ['r-web'], commands: [
    { command: 'npm test', ok: true, seconds: 6, failures: [], repositoryId: 'r-api' },
    { command: 'npm run test:e2e', ok: false, seconds: 85, failures: ['Error: element(s) not found'], repositoryId: 'r-api' },
  ] }),
})

describe('specByRepository', () => {
  it('tells nothing apart for an Intent in one repository', () => {
    expect(specByRepository(null)).toBeNull()
    expect(specByRepository(status({ checks: checks() }))).toBeNull()
    expect(specByRepository(status({ repositories: [{ id: 'r-api', name: 'api' }], checks: checks() }))).toBeNull()
  })

  it('gives each repository its commands, whether no check covers it, and its unexplained files', () => {
    expect(specByRepository(multi())).toEqual([
      { id: 'r-api', name: 'api', uncovered: false, unexplained: ['docs/NOTES.md'], commands: [expect.objectContaining({ command: 'npm test' }), expect.objectContaining({ command: 'npm run test:e2e' })] },
      { id: 'r-web', name: 'web', uncovered: true, unexplained: ['src/legacy.ts'], commands: [] },
      // A file that names no repository of the Intent is not dropped.
      { id: '', name: '', uncovered: false, unexplained: ['README.md'], commands: [] },
    ])
    // Nothing unattributed: no last group.
    expect(specByRepository(status({ repositories: TWO, checks: passed }))!.map((group) => group.id)).toEqual(['r-api', 'r-web', ''])
    expect(specByRepository(status({ repositories: TWO, health: clean, checks: null }))!.map((group) => group.id)).toEqual(['r-api', 'r-web'])
  })
})

let answers: { spec: IntentSpecStatus; started?: IntentSpecStatus; told?: { sent: boolean } }
let calls: Array<{ url: string; method: string }>
const respond = (body: unknown): Response => ({ ok: true, status: 200, json: async () => body, clone() { return this } }) as unknown as Response
beforeEach(() => {
  calls = []
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input), method = init?.method ?? 'GET'
    calls.push({ url, method })
    if (url.endsWith('/flow/f1/pre-hand-off')) return respond({ started: true, step: 'step:game/p2', spec: answers.started })
    if (url.endsWith('/flow/f1/spec/tell-agent')) return respond(answers.told ?? { sent: true })
    if (url.includes('/flow/f1/spec')) return respond({ spec: answers.spec })
    return respond({})
  })
})
const posts = () => calls.filter((call) => call.method === 'POST').map((call) => call.url.replace(/^.*\/api/, ''))

describe('IntentSpecLine (the hand-off card)', () => {
  it('says so when nobody ran the checks on this work yet, and offers to run them before the hand-off', async () => {
    answers = { spec: nothing, started: { ...nothing, checking: true } }
    render(<IntentSpecLine projectId="p1" flowId="f1" />)
    expect(await screen.findByTestId('flow-hand-off-checks')).toHaveTextContent('Checks: not run on this work yet')
    expect(calls[0]!.url).toContain('/flow/f1/spec?fresh=1')
    expect(screen.queryByTestId('flow-hand-off-spec-headline')).toBeNull()
    fireEvent.click(screen.getByTestId('flow-hand-off-spec-sync'))
    await waitFor(() => expect(screen.getByTestId('flow-hand-off-checks')).toHaveTextContent('Checks: running'))
    expect(posts()).toEqual(['/projects/p1/flow/f1/pre-hand-off'])
  })

  it('says what the hand-off will find: the failing check by name, the spec and what it misses', async () => {
    answers = { spec: status({ checks: checks() }) }
    render(<IntentSpecLine projectId="p1" flowId="f1" />)
    expect(await screen.findByTestId('flow-hand-off-checks')).toHaveTextContent('Checks: 1 command of 2 fails')
    expect(screen.getByTestId('flow-hand-off-checks-failing')).toHaveTextContent('npm run test:e2e')
    expect(screen.getByTestId('flow-hand-off-spec-headline')).toHaveTextContent('Spec: synced, 5 of 8 requirements have a tagged test')
    expect(screen.getByTestId('flow-hand-off-spec-misses')).toHaveTextContent('Still missing: 3 requirements with no test · 2 decisions not recorded · 1 changed file not explained')
  })

  it('checks only, with the scribe off: one line, and running the pre-hand-off again from the card', async () => {
    answers = { spec: { ...nothing, checks: { ...passed, current: false } }, started: { ...nothing, checking: true, checks: passed } }
    render(<IntentSpecLine projectId="p1" flowId="f1" />)
    expect(await screen.findByTestId('flow-hand-off-checks')).toHaveTextContent('Checks: 2 commands passed, files changed since')
    expect(screen.queryByTestId('flow-hand-off-spec-headline')).toBeNull()
    fireEvent.click(screen.getByTestId('flow-hand-off-spec-sync'))
    await waitFor(() => expect(screen.getByTestId('flow-hand-off-checks')).toHaveTextContent('Checks: running'))
    expect(posts()).toEqual(['/projects/p1/flow/f1/pre-hand-off'])
    // While it runs no second one is offered.
    expect(screen.queryByTestId('flow-hand-off-spec-sync')).toBeNull()
  })

  it('a status that cannot be read leaves the card alone', async () => {
    vi.mocked(fetch).mockImplementation(async () => { throw new Error('offline') })
    const { container } = render(<IntentSpecLine projectId="p1" flowId="f1" />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})

describe('IntentSpecPill (the Scribe pill on the Intent strip)', () => {
  const open = async () => { fireEvent.click(await screen.findByTestId('flow-spec-pill')); return screen.findByTestId('flow-spec-panel') }

  it('is quiet before anything ran, and offers the pre-hand-off', async () => {
    answers = { spec: nothing, started: { ...nothing, checking: true } }
    render(<IntentSpecPill projectId="p1" flowId="f1" active />)
    const pill = await screen.findByTestId('flow-spec-pill')
    expect(pill).toHaveAttribute('data-tone', 'idle')
    expect(screen.queryByTestId('flow-spec-pill-count')).toBeNull()
    const panel = await open()
    expect(within(panel).getByTestId('flow-spec-panel-checks')).toHaveTextContent('Not run yet on this work.')
    expect(within(panel).queryByTestId('flow-spec-panel-spec')).toBeNull()
    // Nothing to pass on yet.
    expect(within(panel).getByTestId('flow-spec-tell-agent')).toBeDisabled()
    fireEvent.click(within(panel).getByTestId('flow-spec-check'))
    await waitFor(() => expect(screen.getByTestId('flow-spec-pill')).toHaveAttribute('data-tone', 'running'))
    expect(posts()).toEqual(['/projects/p1/flow/f1/pre-hand-off'])
    expect(screen.getByTestId('flow-spec-check')).toBeDisabled()
  })

  it('counts what is open and lists it: each command with why it fails, each missing piece of the spec by id, and the runs', async () => {
    answers = { spec: status({ checks: checks(), history: [
      { ref: 'step:game/p1', kind: 'pre-hand-off', state: 'integrated', at: '2026-12-14T10:00:00.000Z', seconds: 120, costUsd: 0.45, checks: 'failed' },
      { ref: 'step:game/a', kind: 'sync', state: 'integrated', at: '2026-12-14T09:40:00.000Z', seconds: 90, costUsd: 0.41, checks: null },
      { ref: 'step:game/c', kind: 'pre-hand-off', state: 'integrated', at: '2026-12-14T09:10:00.000Z', seconds: 60, costUsd: 0.3, checks: 'passed', automatic: true },
    ] }) }
    render(<IntentSpecPill projectId="p1" flowId="f1" active />)
    expect(await screen.findByTestId('flow-spec-pill-count')).toHaveTextContent('7')
    expect(screen.getByTestId('flow-spec-pill')).toHaveAttribute('data-tone', 'open')
    const panel = await open()
    const commands = within(panel).getAllByTestId('flow-spec-command')
    expect(commands.map((command) => command.getAttribute('data-ok'))).toEqual(['true', 'false'])
    expect(commands[1]).toHaveTextContent('✗ npm run test:e2e · 85 s')
    expect(commands[1]).toHaveTextContent('Error: element(s) not found')
    const spec = within(panel).getByTestId('flow-spec-panel-spec')
    for (const text of ['route/gates', 'route/bats', 'cart/ride', 'D-004 gates do not save', 'docs/NOTES.md']) expect(spec).toHaveTextContent(text)
    const history = within(panel).getAllByTestId('flow-spec-history-entry')
    expect(history).toHaveLength(3)
    // One Specrails started by itself is named apart.
    expect(history[2]).toHaveTextContent('Checkpoint · passed · 60 s · $0.30')
    expect(history[0]).toHaveTextContent('Pre-hand-off · failed · 120 s · $0.45')
    expect(history[1]).toHaveTextContent('Spec sync · 90 s · $0.41')
  })

  it('a multi-repository Intent: each repository is its own block, with its commands, its missing checks and its files', async () => {
    answers = { spec: multi() }
    render(<IntentSpecPill projectId="p1" flowId="f1" active />)
    const panel = await open()
    const blocks = within(panel).getAllByTestId('flow-spec-repository')
    expect(blocks.map((block) => block.getAttribute('data-repository-id'))).toEqual(['r-api', 'r-web', ''])
    expect(within(blocks[0]!).getByTestId('flow-spec-repository-name')).toHaveTextContent('api')
    expect(within(blocks[0]!).getAllByTestId('flow-spec-command').map((command) => command.getAttribute('data-ok'))).toEqual(['true', 'false'])
    expect(within(blocks[0]!).getAllByTestId('flow-spec-command')[1]).toHaveTextContent('Error: element(s) not found')
    // The repository that stopped the checks says why, in place of a command list.
    expect(within(blocks[1]!).getByTestId('flow-spec-repository-name')).toHaveTextContent('web')
    expect(within(blocks[1]!).queryAllByTestId('flow-spec-command')).toHaveLength(0)
    expect(within(blocks[1]!).getByTestId('flow-spec-repository-empty')).toHaveTextContent('No checks configured for this repository')
    const files = within(panel).getAllByTestId('flow-spec-repository-files')
    expect(files.map((group) => [group.getAttribute('data-repository-id'), group.textContent])).toEqual([['r-api', 'apidocs/NOTES.md'], ['r-web', 'websrc/legacy.ts'], ['', 'OtherREADME.md']])
  })

  it('one repository: no repository headings at all', async () => {
    answers = { spec: status({ checks: checks(), repositories: [{ id: 'r-api', name: 'api' }] }) }
    render(<IntentSpecPill projectId="p1" flowId="f1" active />)
    const panel = await open()
    expect(within(panel).queryByTestId('flow-spec-repository')).toBeNull()
    expect(within(panel).getAllByTestId('flow-spec-command')).toHaveLength(2)
  })

  it('shows what the review before the hand-off found, counted with the rest; a clean review says so', async () => {
    const review = { approved: false, score: 74, summary: 'Two tests prove nothing.', issues: ['tests/a.test.js: passes even if the clock is ignored', 'tests/b.test.js: only matches text'], unrequested: [], judged: 18, notDemonstrated: ['audio/board-pulse', 'audio/energy'], step: 'step:game/p1', at: null }
    answers = { spec: status({ health: clean, checks: passed, review }) }
    const { unmount } = render(<IntentSpecPill projectId="p1" flowId="f1" active />)
    expect(await screen.findByTestId('flow-spec-pill-count')).toHaveTextContent('2')
    const panel = await open()
    const section = within(panel).getByTestId('flow-spec-panel-review')
    expect(section).toHaveTextContent("Review: 2 things the hand-off's review would reject · 74/100")
    expect(within(section).getAllByTestId('flow-spec-review-issue').map((item) => item.textContent)).toEqual(review.issues)
    // It was asked for a verdict on every requirement: how many it judged is shown.
    expect(within(section).getByTestId('flow-spec-review-coverage')).toHaveTextContent('18 requirements judged one by one, 2 not demonstrated by their test')
    unmount()
    answers = { spec: status({ health: clean, checks: passed, review: { ...review, approved: true, score: 90, issues: [] } }) }
    render(<IntentSpecPill projectId="p1" flowId="f1" active />)
    expect(await screen.findByTestId('flow-spec-pill')).toHaveAttribute('data-tone', 'clean')
    expect(within(await open()).getByTestId('flow-spec-panel-review')).toHaveTextContent('Review: nothing to fix · 90/100')
  })

  it('hands the notes to the agent only when the person says so, and says what happened', async () => {
    answers = { spec: status({ health: clean, checks: checks() }), told: { sent: true } }
    render(<IntentSpecPill projectId="p1" flowId="f1" active />)
    const panel = await open()
    fireEvent.click(within(panel).getByTestId('flow-spec-tell-agent'))
    expect(await screen.findByTestId('flow-spec-told')).toHaveTextContent('Sent to the agent')
    expect(posts()).toEqual(['/projects/p1/flow/f1/spec/tell-agent'])
  })

  it('all clear reads as clean; a paused Intent can still be read but nothing can be started', async () => {
    answers = { spec: status({ health: clean, checks: passed }) }
    render(<IntentSpecPill projectId="p1" flowId="f1" active={false} />)
    expect(await screen.findByTestId('flow-spec-pill')).toHaveAttribute('data-tone', 'clean')
    const panel = await open()
    expect(within(panel).getByTestId('flow-spec-panel-checks')).toHaveTextContent('Checks: 2 commands pass')
    expect(within(panel).getByTestId('flow-spec-check')).toBeDisabled()
    expect(within(panel).getByTestId('flow-spec-tell-agent')).toBeDisabled()
  })

  it('follows what Specrails does by itself: the socket message of this Intent replaces what it shows', async () => {
    answers = { spec: status({ health: clean, checks: passed }) }
    const handlers = new Map<string, (message: unknown) => void>()
    const socket = { registerHandler: (id: string, fn: (message: unknown) => void) => { handlers.set(id, fn) }, unregisterHandler: (id: string) => { handlers.delete(id) }, connectionStatus: 'connected' as const }
    const { unmount } = render(<SharedWebSocketContext.Provider value={socket as never}><IntentSpecPill projectId="p1" flowId="f1" active /></SharedWebSocketContext.Provider>)
    expect(await screen.findByTestId('flow-spec-pill')).toHaveAttribute('data-tone', 'clean')
    const send = (message: unknown) => act(() => { for (const handler of handlers.values()) handler(message) })
    send({ type: 'flow.spec', projectId: 'p1', flowId: 'other', spec: status({ checks: checks() }) })
    expect(screen.getByTestId('flow-spec-pill')).toHaveAttribute('data-tone', 'clean')
    send({ type: 'flow.spec', projectId: 'p1', flowId: 'f1', spec: status({ health: clean, checks: checks() }) })
    expect(screen.getByTestId('flow-spec-pill')).toHaveAttribute('data-tone', 'open')
    unmount()
    expect(handlers.size).toBe(0)
  })
})
