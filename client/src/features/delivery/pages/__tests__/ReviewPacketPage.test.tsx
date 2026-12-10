import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react'
import React from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ReviewPacket, ReviewPacketResponse } from '../../../../types'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...(actual as object), useNavigate: () => mockNavigate }
})

vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ activeProjectId: 'proj-1', projects: [], isLoading: false, setActiveProjectId: vi.fn() }),
}))

vi.mock('../../../../lib/api', () => ({ getApiBase: () => '/api/projects/proj-1' }))

const mockAct = vi.fn()
const mockCheckout = vi.fn()
vi.mock('../../context/RailPrDecisionContext', () => ({
  useRailPrDecisions: () => ({ decisions: new Map(), hydrated: true, act: mockAct, checkout: mockCheckout }),
}))

const mockOpenTicketDetail = vi.fn()
vi.mock('../../../specs/context/TicketDetailModalContext', () => ({
  useTicketDetailModal: () => ({ openTicketDetail: mockOpenTicketDetail, closeTicketDetail: vi.fn() }),
}))

const mockNotifyGitChanged = vi.fn()
vi.mock('../../../code/lib/git-refresh', () => ({ notifyGitChanged: (id: string) => mockNotifyGitChanged(id) }))

import ReviewPacketPage from '../ReviewPacketPage'

/** Pick a repository from the Radix repository Select (pointer-open, then click the option). */
function chooseRepository(name: string) {
  const trigger = screen.getByRole('combobox')
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  fireEvent.click(screen.getByRole('option', { name }))
}


function packet(over: Partial<ReviewPacket> = {}): ReviewPacket {
  return {
    schemaVersion: 1,
    prDeliveryId: 'del-1',
    railIndex: 0,
    variant: 'success',
    decision: 'on_review',
    statusCode: 'ready_for_review',
    headlineCode: 'headline.success',
    ticketIds: [1],
    baseBranch: 'main',
    loopName: 'Implement',
    prUrl: null,
    prNumber: null,
    succeededCount: 1,
    failedCount: 0,
    totalCount: 1,
    sections: [{
      ticketId: 1, title: 'Add login', problem: 'Nobody can log in.', solution: 'Added a login form.',
      labels: ['auth'], implementationOutcome: 'succeeded', deliveryOutcome: 'ready', changed: true,
      churn: { filesTouched: 2, addedLines: 40, removedLines: 3, testFilesTouched: ['a.test.ts'] },
      runIds: ['run-1'],
    }],
    proof: [
      { tier: 'app-verified', code: 'proof.filesChanged', values: { files: 2, added: 40, removed: 3 } },
      { tier: 'ai-reported', code: 'proof.verificationPassed', values: { count: 1 } },
      { tier: 'reviewer-score', code: 'proof.reviewerScore', values: { overall: 88 } },
    ],
    watchOut: [],
    confidence: { changeName: 'add-login', overall: 88, aspects: { security: 80 }, flags: [] },
    cost: { totalUsd: 2.5, estimated: false },
    evidenceUnavailable: false,
    runIds: ['run-1'],
    supersedesDeliveryId: null,
    revisionNote: null,
    followUp: null,
    followUpReport: null,
    specAddenda: null,
    specAddendaReport: null,
    versions: [{
      prDeliveryId: 'del-1', version: 1, revisionNote: null, decision: 'on_review',
      costUsd: 2.5, costEstimated: false, current: true,
    }],
    chainCostUsd: 2.5,
    chainCostEstimated: false,
    driftNudges: [],
    ...over,
  }
}

function respond(body: Partial<ReviewPacketResponse> & { packet?: ReviewPacket }, status = 200) {
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: status < 400,
    status,
    json: async () => ({
      packet: body.packet ?? packet(),
      acceptCapability: body.acceptCapability ?? {
        target: 'create-pr', hasRemote: true, ghAuthenticated: true, irreversible: false, reasonCode: 'pr-capable',
      },
      snapshot: body.snapshot ?? {},
    }),
  }) as unknown as typeof fetch
}

function renderPage(entry = '/review/del-1') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/review/:prDeliveryId" element={<ReviewPacketPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Discard is destructive: it asks first, then runs through the confirm. */
async function discardThroughConfirm() {
  fireEvent.click(await screen.findByTestId('packet-discard'))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Throw this away' }))
}

// The stubbed fetch is GLOBAL: without restoring it, a later test file sharing
// this worker inherits the stub and its own data loads silently return packets.
const realFetch = globalThis.fetch
beforeEach(() => {
  vi.clearAllMocks()
  mockAct.mockResolvedValue({ status: 200, ok: true, decision: 'pr_draft' })
})
afterEach(() => { globalThis.fetch = realFetch })

describe('ReviewPacketPage — conflict recovery', () => {
  const target = { repositoryId: 'repo', expectedDeliveryCommit: 'a'.repeat(40), expectedBaseCommit: 'b'.repeat(40) }

  it('[spec:local-delivery-conflict-recovery/review-starts-recovery-after-confirmation-and-shows-progress] starts recovery after confirmation and displays durable progress', async () => {
    respond({})
    const fetch = vi.mocked(globalThis.fetch)
    const packetResponse = fetch.getMockImplementation()!
    let started = false
    fetch.mockImplementation(async (url, init) => {
      if (!String(url).endsWith('/conflict-recovery')) return packetResponse(url, init)
      if (init?.method === 'POST') {
        started = true
        return new Response(JSON.stringify({ attemptId: 'attempt' }), { status: 202 })
      }
      return new Response(JSON.stringify(started
        ? { target: null, attempt: { attemptId: 'attempt', phase: 'verifying', verificationRunId: 'verification', unresolvedPaths: [] } }
        : { target, conflictFiles: ['src/cart.ts'], baseCommit: target.expectedBaseCommit, attempt: null }))
    })
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Resolve and verify' }))
    const dialog = await screen.findByRole('dialog')
    expect(started).toBe(false)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Resolve and verify' }))
    expect(await screen.findByText('Verifying the updated delivery…')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open verification log' })).toHaveAttribute('href', '/jobs/verification')
    expect(fetch).toHaveBeenCalledWith('/api/projects/proj-1/pr-deliveries/del-1/conflict-recovery', expect.objectContaining({
      method: 'POST', body: JSON.stringify(target),
    }))
    expect(screen.getByTestId('packet-accept')).toBeDisabled()
    expect(mockAct).not.toHaveBeenCalled()
  })

  it('[spec:local-delivery-conflict-recovery/review-starts-recovery-after-confirmation-and-shows-progress] [spec:local-delivery-conflict-recovery/recovery-attempts-persist-per-project] reopens the manual outcome with the unresolved paths', async () => {
    respond({})
    const fetch = vi.mocked(globalThis.fetch)
    const packetResponse = fetch.getMockImplementation()!
    fetch.mockImplementation(async (url, init) => String(url).endsWith('/conflict-recovery')
      ? new Response(JSON.stringify({ target: null, attempt: {
        attemptId: 'attempt', phase: 'manual_intervention_required', unresolvedPaths: ['src/cart.ts'], failureReason: null,
      } }))
      : packetResponse(url, init))
    renderPage()

    expect(await screen.findByText('Some files still need manual attention. The original delivery is available.')).toBeInTheDocument()
    expect(screen.getByText('src/cart.ts')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resolve and verify' })).not.toBeInTheDocument()
  })
  it('[spec:local-delivery-conflict-recovery/integration-stays-a-separate-confirmed-decision-after-recovery] offers the confirmed local integration after a verified recovery, never integrating by itself', async () => {
    const candidate = 'c'.repeat(40)
    respond({ snapshot: { prDeliveryId: 'del-1', railIndex: 0, decision: 'on_review', deliverySha: candidate } })
    const fetch = vi.mocked(globalThis.fetch)
    const packetResponse = fetch.getMockImplementation()!
    fetch.mockImplementation(async (url, init) => String(url).endsWith('/conflict-recovery')
      ? new Response(JSON.stringify({ target: null, attempt: {
        attemptId: 'attempt', phase: 'verified', candidateCommit: candidate, verificationRunId: 'verification', unresolvedPaths: [], failureReason: null,
      } }))
      : packetResponse(url, init))
    renderPage()

    await waitFor(() => expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/conflict-recovery'))).toBe(true))
    fireEvent.click(await screen.findByTestId('packet-accept'))
    expect(mockAct).not.toHaveBeenCalled()
    expect(screen.getByText(/writes the changes directly into your project/i)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('packet-accept-confirm'))
    await waitFor(() => expect(mockAct).toHaveBeenCalledWith(0, 'merge-local', 'on_review', 'del-1'))
  })
})

describe('ReviewPacketPage — Overview / Changes tabs', () => {
  it('keeps Overview as the default and loads the changes only when the tab is opened', async () => {
    respond({})
    renderPage()
    const overview = await screen.findByRole('tab', { name: 'Overview' })
    expect(overview).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Changes' })).toHaveAttribute('aria-selected', 'false')
    expect(vi.mocked(fetch).mock.calls.some((c) => String(c[0]).includes('/changes'))).toBe(false)
    expect(document.getElementById('packet-panel-changes')).toHaveAttribute('hidden')
  })

  it('opens the Changes tab from ?tab=changes and asks the server for the delivery changes', async () => {
    respond({})
    renderPage('/review/del-1?tab=changes')
    expect(await screen.findByRole('tab', { name: 'Changes' })).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some((c) => String(c[0]) === '/api/projects/proj-1/rails/pr-deliveries/del-1/changes')).toBe(true))
  })

  it('keeps one page width across tabs; only the Overview panel is held to a reading measure', async () => {
    respond({})
    renderPage()
    const article = (await screen.findByRole('tab', { name: 'Overview' })).closest('article') as HTMLElement
    expect(article).toHaveClass('max-w-7xl')
    expect(article.className).not.toMatch(/max-w-3xl/)
    expect(screen.getByTestId('packet-overview-panel')).toHaveClass('max-w-3xl', 'mx-auto')
    fireEvent.click(screen.getByRole('tab', { name: 'Changes' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Changes' })).toHaveAttribute('aria-selected', 'true'))
    // The header does not move when the tab changes.
    expect(article).toHaveClass('max-w-7xl')
    expect(screen.getByTestId('packet-overview-panel')).toHaveClass('hidden')
  })

  it('switches tabs with the arrow keys', async () => {
    respond({})
    renderPage()
    const overview = await screen.findByRole('tab', { name: 'Overview' })
    fireEvent.keyDown(overview, { key: 'ArrowRight' })
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Changes' })).toHaveAttribute('aria-selected', 'true'))
  })
})

describe('ReviewPacketPage — above the fold', () => {
  it('requests a revision of the grouped generation while reviewing an individual repository', async () => {
    respond({ packet: packet({ prDeliveryId: 'child-api' }), snapshot: {
      prDeliveryId: 'del-1', railIndex: 0, decision: 'on_review',
      executionManifest: { version: 1, groupId: 'del-1', projectId: 'proj-1', primaryRepositoryId: 'web', artifactRepositoryId: 'api', selectedRepositoryIds: ['web', 'api'], repositories: [] },
    } as ReviewPacketResponse['snapshot'] })
    renderPage('/review/del-1?repositoryId=api')
    fireEvent.click(await screen.findByTestId('packet-request-changes'))
    fireEvent.change(screen.getByTestId('packet-revision-input'), { target: { value: 'Fix the API contract across both repos' } })
    fireEvent.click(screen.getByTestId('packet-revision-submit'))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/projects/proj-1/rails/0/launch', expect.objectContaining({
      body: JSON.stringify({ revisionOfDeliveryId: 'del-1', revisionNote: 'Fix the API contract across both repos', repositoryIds: ['web', 'api'] }),
    })))
  })

  it('leads with the verdict, the confidence pill and the cost', async () => {
    respond({})
    renderPage()
    expect(await screen.findByText('Your change is ready for review')).toBeInTheDocument()
    expect(screen.getByText('AI reviewer confidence 88/100')).toBeInTheDocument()
    expect(screen.getByText('This build cost $2.50')).toBeInTheDocument()
  })

  it('shows what the delivered proposal says changed, and why, instead of "No summary was recorded"', async () => {
    respond({
      packet: packet({ sections: [{
        ...packet().sections[0],
        solution: null,
        solutionOverflow: null,
        whatChanged: '- `parse()` accepts `w` and `d` components.\n- Version bumped to 1.5.0.',
        whyChanged: 'Callers convert days by hand.',
      }] }),
    })
    renderPage()
    expect(await screen.findByText('Your change is ready for review')).toBeInTheDocument()
    fireEvent.click(screen.getByText('What was done'))
    const block = screen.getByTestId('packet-what-changed')
    expect(block).toHaveTextContent('What changed')
    expect(block).toHaveTextContent('Version bumped to 1.5.0.')
    expect(block).toHaveTextContent('Callers convert days by hand.')
    expect(screen.queryByText('No summary was recorded.')).not.toBeInTheDocument()
  })

  it('renders the spec narrative as markdown — lists stay lists, code reads as code, the overflow sits behind a disclosure', async () => {
    respond({
      packet: packet({ sections: [{
        ...packet().sections[0],
        problem: 'The game only listens for `keydown` (`game.js:935`).',
        solution: '**Proposed Solution**\n\n1. Tap Left/Right to move.\n2. Tap Rotate, identical to `ArrowUp`.',
        solutionOverflow: '**Proposed Solution**\n\n1. Tap Left/Right to move.\n2. Tap Rotate.\n3. Hold Soft Drop.',
      }] }),
    })
    renderPage()
    expect(await screen.findByText('Your change is ready for review')).toBeInTheDocument()
    fireEvent.click(screen.getByText('What was done'))
    // The spec's proposal is the collapsed PLAN, never reported as what was done.
    const plan = screen.getByText('Planned approach (from the spec)')
    expect(plan.closest('details')?.open).toBe(false)
    fireEvent.click(plan)
    // A numbered journey renders as an ordered list, not one run-on paragraph.
    const items = [...document.querySelectorAll('ol > li')].filter((li) => /Tap (Left|Rotate)/.test(li.textContent ?? ''))
    expect(items.length).toBeGreaterThanOrEqual(2)
    // Backticks become code chips; bold labels become <strong>.
    expect(screen.getAllByText('keydown').some((el) => el.tagName === 'CODE')).toBe(true)
    expect(screen.getAllByText('Proposed Solution').some((el) => el.tagName === 'STRONG')).toBe(true)
    // The plan shows the FULL text (overflow), not the clamped digest.
    expect(screen.getByText('Hold Soft Drop.')).toBeInTheDocument()
  })

  it('shows the frozen follow-up with the run\'s per-comment verdicts, and "Not reported" — never "resolved" — when the run said nothing', async () => {
    const followUp = {
      id: 'fu-1', version: 1 as const, kind: 'pr-review-fix' as const, hash: 'h'.repeat(64),
      comments: [
        { id: 'c1', source: 'user-paste' as const, author: 'reviewer', path: 'lib/api.ts', line: null, body: 'send `Idempotency-Key` per pair' },
        { id: 'c2', source: 'github' as const, author: null, path: 'lib/promoteRun.ts', line: 40, body: 'unknown for ambiguous failures' },
      ],
      scope: { objective: 'Resolve only the two comments', requiredOutcomes: [], excludedChanges: ['Lesson selection UI'], verification: [] },
      openspecChangeName: null,
    }
    respond({ packet: packet({ followUp, followUpReport: [{ commentId: 'c1', verdict: 'resolved', files: 'lib/api.ts', tests: 'api.test.ts', notes: null }] }) })
    renderPage()
    expect(await screen.findByText('Your change is ready for review')).toBeInTheDocument()
    const section = screen.getByTestId('packet-follow-up')
    expect(section).toHaveTextContent('lib/api.ts')
    expect(section).toHaveTextContent('api.test.ts')
    const verdicts = screen.getAllByTestId('packet-follow-up-verdict').map((el) => el.textContent)
    expect(verdicts).toEqual(['Resolved', 'Not reported'])
    expect(section).toHaveTextContent('The run did not report this comment.')
    expect(screen.getByText('Ruled out:', { exact: false })).toBeInTheDocument()
    // Inline code in a pasted comment renders as code, not backticks.
    expect(screen.getAllByText('Idempotency-Key').some((el) => el.tagName === 'CODE')).toBe(true)
  })

  it('shows the frozen spec addenda with the run\'s own verdicts and "Not reported" when it said nothing', async () => {
    const specAddenda = [
      { ticketId: 1, id: 'a1', kind: 'change-request' as const, title: 'Idempotency keys', hash: 'h1' },
      { ticketId: 1, id: 'a2', kind: 'constraint' as const, title: 'No new deps', hash: 'h2' },
    ]
    respond({ packet: packet({ specAddenda, specAddendaReport: [{ addendumId: 'a1', verdict: 'applied', files: 'lib/api.ts', tests: 'api.test.ts', notes: null }] }) })
    renderPage()
    expect(await screen.findByText('Your change is ready for review')).toBeInTheDocument()
    const section = screen.getByTestId('packet-addenda')
    expect(section).toHaveTextContent('Idempotency keys')
    expect(section).toHaveTextContent('lib/api.ts')
    expect(section).toHaveTextContent('Constraint')
    const verdicts = screen.getAllByTestId('packet-addenda-verdict').map((el) => el.textContent)
    expect(verdicts).toEqual(['Applied', 'Not reported'])
    expect(section).toHaveTextContent('The run did not report this addendum.')
  })

  it('marks an estimated cost and shows an em-dash when unknown', async () => {
    respond({ packet: packet({ cost: { totalUsd: 1.5, estimated: true } }) })
    const { unmount } = renderPage()
    expect(await screen.findByText('This build cost ~$1.50')).toBeInTheDocument()
    unmount()

    respond({ packet: packet({ cost: { totalUsd: null, estimated: false } }) })
    renderPage()
    expect(await screen.findByText('This build cost —')).toBeInTheDocument()
  })

  it('proves the final verification and folds the earlier failed runs away as history', async () => {
    respond({ packet: packet({ proof: [{ tier: 'app-verified', code: 'proof.hostCommandPassed', values: { label: 'node --test test/', exitCode: 0, seconds: 1 }, rawExcerpt: 'ok 3',
      earlier: [{ passed: false, exitCode: 1, seconds: 2, rawExcerpt: 'not ok 3' }] }] }) })
    renderPage()
    fireEvent.click(await screen.findByText('How it was checked'))
    const history = await screen.findByTestId('packet-proof-earlier')
    expect(history.tagName).toBe('DETAILS')
    expect(history).not.toHaveAttribute('open')
    expect(history).toHaveTextContent('1 earlier run of this check')
    expect(history).toHaveTextContent('Failed with exit code 1 (2 s), before the fix that made it pass')
  })

  it('words the measured counts in the singular or the plural, never "branch(es)"', async () => {
    respond({ packet: packet({ proof: [
      { tier: 'app-verified', code: 'proof.filesChanged', values: { files: 1, added: 4, removed: 0 } },
      { tier: 'app-verified', code: 'proof.testFilesChanged', values: { count: 1 } },
      { tier: 'app-verified', code: 'proof.commitsRecorded', values: { branches: 1 } },
      { tier: 'app-verified', code: 'proof.commitsRecorded', values: { branches: 3 } },
    ] }) })
    renderPage()
    fireEvent.click(await screen.findByText('How it was checked'))
    expect(await screen.findByText('1 file changed (+4 / −0 lines)')).toBeInTheDocument()
    expect(screen.getByText('1 test file was changed')).toBeInTheDocument()
    expect(screen.getByText('Work was recorded on 1 branch')).toBeInTheDocument()
    expect(screen.getByText('Work was recorded on 3 branches')).toBeInTheDocument()
  })

  it('says what a qualified delivery rests on, in plain words, and keeps the specifics of the run', async () => {
    respond({ packet: packet({ watchOut: [
      { tier: 'app-verified', code: 'watch.evidenceQualified', values: { count: 1, flag: 'flaky_pass' }, rawExcerpt: '1 check passed on a re-run after a failure (flaky).\n- npm test' },
    ] }) })
    const { unmount } = renderPage()
    expect(await screen.findByText(/Not a clean delivery, because of what its checks rest on:/)).toBeInTheDocument()
    expect(screen.getByTestId('packet-evidence-statement')).toHaveTextContent('1 check passed on a re-run after a failure (flaky).')
    // The statement is said once; the command it is about stays.
    expect(screen.getByText('- npm test')).toBeInTheDocument()
    expect(screen.getAllByText(/passed on a re-run after a failure/)).toHaveLength(1)
    unmount()
    // A dropped proposed check has no specifics: the sentence alone.
    respond({ packet: packet({ watchOut: [{ tier: 'app-verified', code: 'watch.evidenceQualified', values: { flag: 'dropped_check' }, rawExcerpt: 'A check the run\'s own plan proposed could not launch and was dropped by the person\'s decision; only the configured checks passed on the delivered tree.' }] }) })
    const dropped = renderPage()
    expect(await screen.findByTestId('packet-evidence-statement')).toHaveTextContent('could not launch and was dropped by the person\'s decision')
    expect(document.querySelector('pre')).toBeNull()
    dropped.unmount()
    // Several relaxations at once are one prominent line, with each of them listed.
    respond({ packet: packet({ watchOut: [{ tier: 'app-verified', code: 'watch.evidenceStacked', values: { count: 2 }, rawExcerpt: '- 1 check passed on a re-run after a failure (flaky)\n- not verified here on the delivered tree' }] }) })
    renderPage()
    expect(await screen.findByText('This delivery rests on 2 relaxations at once. Read it as weaker evidence than any one of them alone:')).toBeInTheDocument()
    expect(screen.getByText(/- not verified here on the delivered tree/)).toBeInTheDocument()
  })

  it('says the reviewer score is unavailable rather than implying a good one', async () => {
    respond({ packet: packet({ confidence: null }) })
    renderPage()
    expect(await screen.findByText('No reviewer score')).toBeInTheDocument()
  })
})

describe('ReviewPacketPage — repository evidence identity', () => {
  function mockPacketFetch(...responses: Array<Response | (() => Promise<Response>)>) {
    const next = vi.fn()
    for (const response of responses) next.mockImplementationOnce(typeof response === 'function' ? response : async () => response)
    globalThis.fetch = vi.fn((url) => String(url).includes('/packet') ? next() : Promise.resolve({ ok: true, status: 200, json: async () => ({ chains: [] }) } as Response))
    return next
  }

  function responseFor(repositoryId: string, headline = `${repositoryId} evidence`): Response {
    return { ok: true, status: 200, json: async () => ({
      // Unknown headline codes fall back to the generic headline, so the
      // per-repository identity is carried by the section title instead.
      packet: packet({ prDeliveryId: `child-${repositoryId}`, sections: [{ ...packet().sections[0]!, title: headline }] }),
      acceptCapability: { target: 'create-pr', hasRemote: true, ghAuthenticated: true, irreversible: false, reasonCode: 'pr-capable' },
      snapshot: { prDeliveryId: 'del-1', railIndex: 0, decision: 'on_review', repositoryDeliveries: ['web', 'api'].map((id) => ({
        repositoryId: id, deliveryId: `child-${id}`, name: id, path: `/tmp/${id}`,
        decision: 'on_review', implementationOutcome: 'succeeded', deliveryOutcome: 'ready',
        branch: `feature-${id}`, baseBranch: 'main', deliverySha: 'a'.repeat(40),
      })) },
    }) } as Response
  }

  it('hides the previous repository evidence and all actions until the selected repository loads', async () => {
    let finishApi!: (response: Response) => void
    const requests = mockPacketFetch(responseFor('web'), () => new Promise<Response>((resolve) => { finishApi = resolve }))
    renderPage('/review/del-1?repositoryId=web')
    expect(await screen.findByText(/web evidence/)).toBeInTheDocument()
    chooseRepository('api')
    expect(screen.queryByText(/web evidence/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('packet-accept')).not.toBeInTheDocument()
    expect(screen.queryByTestId('repository-deliveries')).not.toBeInTheDocument()
    expect(mockAct).not.toHaveBeenCalled()
    expect(mockCheckout).not.toHaveBeenCalled()
    await act(async () => { finishApi(responseFor('api')) })
    expect(await screen.findByText(/api evidence/)).toBeInTheDocument()
    // Keep the post-action refresh pending so the test only checks the dispatch.
    requests.mockImplementationOnce(() => new Promise<Response>(() => {}))
    await act(async () => { fireEvent.click(screen.getByTestId('packet-accept')) })
    expect(mockAct).toHaveBeenCalledWith(0, 'create-pr', 'on_review', 'del-1', 'api')
  })

  it('does not let a late action reload or invalidate the next repository request', async () => {
    let finishAction!: (value: { status: number; ok: boolean }) => void
    let finishApi!: (response: Response) => void
    mockAct.mockImplementationOnce(() => new Promise((resolve) => { finishAction = resolve }))
    const requests = mockPacketFetch(responseFor('web'), () => new Promise<Response>((resolve) => { finishApi = resolve }))
    renderPage('/review/del-1?repositoryId=web')
    fireEvent.click(await screen.findByTestId('packet-accept'))
    chooseRepository('api')
    await act(async () => { finishAction({ status: 200, ok: true }) })
    expect(requests).toHaveBeenCalledTimes(2)
    await act(async () => { finishApi(responseFor('api')) })
    expect(await screen.findByText(/api evidence/)).toBeInTheDocument()
    expect(screen.queryByText(/web evidence/)).not.toBeInTheDocument()
  })

  it('ignores an old action after leaving and returning to the same repository', async () => {
    let finishAction!: (value: { status: number; ok: boolean }) => void
    let finishNewWeb!: (response: Response) => void
    mockAct.mockImplementationOnce(() => new Promise((resolve) => { finishAction = resolve }))
    const requests = mockPacketFetch(responseFor('web'), responseFor('api'), () => new Promise<Response>((resolve) => { finishNewWeb = resolve }))
    renderPage('/review/del-1?repositoryId=web')
    fireEvent.click(await screen.findByTestId('packet-accept'))
    chooseRepository('api')
    await screen.findByText(/api evidence/)
    chooseRepository('web')
    await act(async () => { finishAction({ status: 200, ok: true }) })
    expect(requests).toHaveBeenCalledTimes(3)
    await act(async () => { finishNewWeb(responseFor('web', 'current web evidence')) })
    expect(await screen.findByText(/current web evidence/)).toBeInTheDocument()
    expect(mockNotifyGitChanged).not.toHaveBeenCalled()
  })
})

describe('ReviewPacketPage — decision verbs', () => {
  it('offers Accept as opening a pull request when GitHub is available', async () => {
    respond({})
    renderPage()
    expect(await screen.findByTestId('packet-accept')).toHaveTextContent('Accept and open a pull request')
    expect(screen.getByTestId('packet-discard')).toBeInTheDocument()
  })

  it('executes create-pr through the shared decision caller', async () => {
    respond({})
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-accept'))
    await waitFor(() => expect(mockAct).toHaveBeenCalledWith(0, 'create-pr', 'on_review', 'del-1'))
    await waitFor(() => expect(mockNotifyGitChanged).toHaveBeenCalledWith('proj-1'))
  })

  it('never merges into the checkout without an explicit irreversibility confirm', async () => {
    respond({
      acceptCapability: {
        target: 'merge-local', hasRemote: false, ghAuthenticated: false, irreversible: true, reasonCode: 'no-remote',
      },
    })
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-accept'))
    // First click only reveals the consequence — no POST yet.
    expect(mockAct).not.toHaveBeenCalled()
    expect(screen.getByText(/writes the changes directly into your project/i)).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('packet-accept-confirm'))
    await waitFor(() => expect(mockAct).toHaveBeenCalledWith(0, 'merge-local', 'on_review', 'del-1'))
  })

  it('lets the user back out of the irreversible confirm', async () => {
    respond({
      acceptCapability: {
        target: 'merge-local', hasRemote: false, ghAuthenticated: false, irreversible: true, reasonCode: 'no-remote',
      },
    })
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-accept'))
    fireEvent.click(screen.getByText('Cancel'))
    expect(mockAct).not.toHaveBeenCalled()
    expect(screen.getByTestId('packet-accept')).toBeInTheDocument()
  })

  it('renders a neutral message when another surface already answered', async () => {
    respond({})
    mockAct.mockResolvedValue({ status: 409, ok: false, error: 'stale_decision' })
    renderPage()
    await discardThroughConfirm()
    expect(await screen.findByText('Someone already answered this.')).toBeInTheDocument()
  })

  it('reports a failed action without pretending it worked', async () => {
    respond({})
    mockAct.mockResolvedValue({ status: 502, ok: false, error: 'gh failed' })
    renderPage()
    await discardThroughConfirm()
    expect(await screen.findByText('That action did not go through.')).toBeInTheDocument()
    expect(mockNotifyGitChanged).not.toHaveBeenCalled()
  })

  it('does not confuse a safety conflict with an already answered decision', async () => {
    respond({})
    mockAct.mockResolvedValue({ status: 409, ok: false, error: 'delivery_not_verified' })
    renderPage()
    await discardThroughConfirm()
    expect(await screen.findByText('That action did not go through.')).toBeInTheDocument()
    expect(screen.queryByText('Someone already answered this.')).not.toBeInTheDocument()
  })

  it('defers to the technical controls for a state the verbs cannot describe', async () => {
    respond({
      packet: packet({
        decision: 'pr_failed', statusCode: 'push_failed', variant: 'success',
      }),
    })
    renderPage()
    expect(await screen.findByText(/needs a technical decision/i)).toBeInTheDocument()
    expect(screen.queryByTestId('packet-accept')).not.toBeInTheDocument()
    expect(screen.queryByTestId('packet-discard')).not.toBeInTheDocument()
  })

  it('shows a working state instead of verbs while the run is still building', async () => {
    respond({ packet: packet({ decision: 'building', statusCode: 'implementation_running' }) })
    renderPage()
    expect(await screen.findByText('Still working on this…')).toBeInTheDocument()
    expect(screen.queryByTestId('packet-accept')).not.toBeInTheDocument()
  })

  it('asks before discarding and does nothing when the user backs out', async () => {
    respond({})
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-discard'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/cannot be undone/i)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mockAct).not.toHaveBeenCalled()
  })

  it('offers acknowledge-not-discard on a nothing-changed delivery', async () => {
    respond({
      packet: packet({
        decision: 'no_changes', statusCode: 'no_changes', variant: 'no-changes',
        headlineCode: 'headline.noChanges',
      }),
    })
    renderPage()
    expect(await screen.findByText('Nothing needed changing')).toBeInTheDocument()
    expect(screen.getByTestId('packet-accept')).toHaveTextContent('Accept — nothing to change')
    expect(screen.queryByTestId('packet-discard')).not.toBeInTheDocument()
  })
})

describe('ReviewPacketPage — proof presentation', () => {
  it('labels each tier with its provenance caveat', async () => {
    respond({})
    renderPage()
    fireEvent.click(await screen.findByText('How it was checked'))
    expect(screen.getByText('Measured by Specrails')).toBeInTheDocument()
    expect(screen.getByText('Reported by the AI')).toBeInTheDocument()
    expect(screen.getByText(/Specrails did not run these checks itself/i)).toBeInTheDocument()
    expect(screen.getByText("AI reviewer's self-assessment")).toBeInTheDocument()
  })

  it('shows agent output only inside a labelled raw block', async () => {
    respond({
      packet: packet({
        proof: [{ tier: 'ai-reported', code: 'proof.verifyOutput', rawExcerpt: 'Tests 6818 passed' }],
      }),
    })
    renderPage()
    fireEvent.click(await screen.findByText('How it was checked'))
    expect(screen.getByText('Tests 6818 passed').tagName).toBe('PRE')
  })

  it('flags evidence as unavailable on the section header', async () => {
    respond({ packet: packet({ evidenceUnavailable: true }) })
    renderPage()
    expect(await screen.findByText('evidence unavailable')).toBeInTheDocument()
  })

  it('renders the watch-out block only when there is something real to say', async () => {
    respond({})
    const { unmount } = renderPage()
    await screen.findByText('Your change is ready for review')
    expect(screen.queryByText('Worth a look before you accept')).not.toBeInTheDocument()
    unmount()

    respond({
      packet: packet({
        watchOut: [{ tier: 'reviewer-score', code: 'watch.humanReviewRecommended', values: { overall: 55 } }],
      }),
    })
    renderPage()
    expect(await screen.findByText('Worth a look before you accept')).toBeInTheDocument()
    expect(screen.getByText(/recommends a person look at it/i)).toBeInTheDocument()
  })
})

describe('ReviewPacketPage — sections', () => {
  it('opens the ticket modal from the what-you-asked chip', async () => {
    respond({})
    renderPage()
    fireEvent.click(await screen.findByText(/#1 Add login/))
    expect(mockOpenTicketDetail).toHaveBeenCalledWith(1)
  })

  it('states plainly when batch churn cannot be split per request', async () => {
    respond({
      packet: packet({
        sections: [{
          ticketId: 1, title: 'A', problem: null, solution: 'did it', labels: [],
          implementationOutcome: 'succeeded', deliveryOutcome: 'ready', changed: true,
          churn: null, runIds: ['run-1'],
        }],
      }),
    })
    renderPage()
    fireEvent.click(await screen.findByText('What was done'))
    expect(screen.getByText(/not per request/i)).toBeInTheDocument()
  })

  it('reports the durable outcome as facts and shows the spec plan collapsed, rendered as markdown', async () => {
    respond({
      packet: packet({
        sections: [
          {
            ticketId: 8, title: 'Touch controls', problem: 'Only `keydown` works.', labels: [],
            solution: '**Proposed Solution**\n\n1. Tap `Left`/`Right`. 2. Tap Rotate, like `ArrowUp`. 3. Tap Hold.',
            implementationOutcome: 'succeeded', deliveryOutcome: 'ready', changed: true,
            churn: { filesTouched: 12, addedLines: 644, removedLines: 0, testFilesTouched: ['tests/touch.test.js'] }, runIds: ['run-1'],
          },
          {
            ticketId: 9, title: 'Broken one', problem: null, solution: null, labels: [],
            implementationOutcome: 'failed', deliveryOutcome: 'blocked', changed: false,
            churn: { filesTouched: 0, addedLines: 0, removedLines: 0, testFilesTouched: [] }, runIds: ['run-2'],
          },
        ],
      }),
    })
    renderPage()
    fireEvent.click(await screen.findByText('What was done'))
    const pills = screen.getAllByTestId('packet-outcome-pill').map((el) => el.textContent)
    expect(pills).toEqual(['Implemented', 'Could not be completed'])
    expect(screen.getByText(/1 test file touched/)).toBeInTheDocument()
    expect(screen.getByText(/No test files touched/)).toBeInTheDocument()
    // The plan is labelled as the plan, collapsed, and never shown as raw markdown.
    expect(screen.getByText('Planned approach (from the spec)')).toBeInTheDocument()
    expect(screen.queryByText(/\*\*Proposed Solution\*\*/)).not.toBeInTheDocument()
    expect(screen.getByText('Proposed Solution').tagName).toBe('STRONG')
    // An inline "1. … 2. … 3." paragraph unfolds into a real ordered list.
    expect(screen.getAllByRole('listitem').filter((li) => li.parentElement?.tagName === 'OL')).toHaveLength(3)
    expect(screen.getByText('No summary was recorded.')).toBeInTheDocument()
    // "What you asked for" renders markdown too (inline code, not backticks).
    expect(screen.getByText('keydown').tagName).toBe('CODE')
  })
})

describe('ReviewPacketPage — failures', () => {
  it('explains a missing review rather than rendering an empty page', async () => {
    respond({}, 404)
    renderPage()
    expect(await screen.findByText('This review could not be found.')).toBeInTheDocument()
  })

  it('survives a network error', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch
    renderPage()
    expect(await screen.findByText('The review could not be loaded.')).toBeInTheDocument()
  })

  it('retries a failed load and offers no retry for a missing review', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'))
    globalThis.fetch = fetchMock as unknown as typeof fetch
    renderPage()
    await screen.findByText('The review could not be loaded.')
    const calls = fetchMock.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(calls))
  })

  it('does not offer Retry when the review does not exist', async () => {
    respond({}, 404)
    renderPage()
    await screen.findByText('This review could not be found.')
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('navigates back to the board', async () => {
    respond({})
    renderPage()
    fireEvent.click(await screen.findByText('Back to the board'))
    expect(mockNavigate).toHaveBeenCalledWith('/')
  })
})

describe('ReviewPacketPage — ask for changes (Wave 3)', () => {
  function fetchSpy(nextDeliveryId?: string) {
    const calls: Array<{ url: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : undefined })
      if (String(url).includes('/launch')) {
        return { ok: true, status: 202, json: async () => ({ loopRunIds: ['run-2'], prDeliveryId: nextDeliveryId }) } as unknown as Response
      }
      return {
        ok: true, status: 200,
        json: async () => ({
          packet: packet(),
          acceptCapability: { target: 'create-pr', hasRemote: true, ghAuthenticated: true, irreversible: false, reasonCode: 'pr-capable' },
          snapshot: {},
        }),
      } as unknown as Response
    }) as unknown as typeof fetch
    return calls
  }

  it('launches a revision carrying the sentence, scoped to this delivery', async () => {
    const calls = fetchSpy()
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-request-changes'))
    fireEvent.change(screen.getByTestId('packet-revision-input'), { target: { value: 'make it blue' } })
    fireEvent.click(screen.getByTestId('packet-revision-submit'))

    await waitFor(() => {
      const launch = calls.find((c) => c.url.includes('/launch'))
      expect(launch?.body).toEqual({ revisionOfDeliveryId: 'del-1', revisionNote: 'make it blue' })
    })
  })

  it('follows the new delivery after Implement accepts the change request', async () => {
    fetchSpy('del-2')
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-request-changes'))
    fireEvent.change(screen.getByTestId('packet-revision-input'), { target: { value: 'implement the addendum' } })
    fireEvent.click(screen.getByTestId('packet-revision-submit'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/review/del-2'))
  })

  it('will not send an empty change request', async () => {
    fetchSpy()
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-request-changes'))
    expect(screen.getByTestId('packet-revision-submit')).toBeDisabled()
    fireEvent.change(screen.getByTestId('packet-revision-input'), { target: { value: '   ' } })
    expect(screen.getByTestId('packet-revision-submit')).toBeDisabled()
  })

  it('keeps the typed text when the launch fails', async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (String(url).includes('/launch')) {
        return { ok: false, status: 500, json: async () => ({ error: 'boom' }) } as unknown as Response
      }
      return {
        ok: true, status: 200,
        json: async () => ({
          packet: packet(),
          acceptCapability: { target: 'create-pr', hasRemote: true, ghAuthenticated: true, irreversible: false, reasonCode: 'pr-capable' },
          snapshot: {},
        }),
      } as unknown as Response
    }) as unknown as typeof fetch
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-request-changes'))
    fireEvent.change(screen.getByTestId('packet-revision-input'), { target: { value: 'make it blue' } })
    fireEvent.click(screen.getByTestId('packet-revision-submit'))
    expect(await screen.findByText(/Your text was kept/i)).toBeInTheDocument()
    expect(screen.getByTestId('packet-revision-input')).toHaveValue('make it blue')
  })

  it('explains a raced resolution instead of a generic failure', async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (String(url).includes('/launch')) {
        return { ok: false, status: 409, json: async () => ({ error: 'invalid_revision_target' }) } as unknown as Response
      }
      return {
        ok: true, status: 200,
        json: async () => ({
          packet: packet(),
          acceptCapability: { target: 'create-pr', hasRemote: true, ghAuthenticated: true, irreversible: false, reasonCode: 'pr-capable' },
          snapshot: {},
        }),
      } as unknown as Response
    }) as unknown as typeof fetch
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-request-changes'))
    fireEvent.change(screen.getByTestId('packet-revision-input'), { target: { value: 'x' } })
    fireEvent.click(screen.getByTestId('packet-revision-submit'))
    expect(await screen.findByText(/just resolved elsewhere/i)).toBeInTheDocument()
  })

  it('promises no duration (nothing measured yet)', async () => {
    fetchSpy()
    renderPage()
    fireEvent.click(await screen.findByTestId('packet-request-changes'))
    const hint = screen.getByText(/Implement applies your change on the existing branch/i)
    expect(hint.textContent).not.toMatch(/\d+\s*(min|minute)/i)
  })
})

describe('ReviewPacketPage — version lineage and drift (Wave 3)', () => {
  it('hides the version section for an unrevised delivery', async () => {
    respond({})
    renderPage()
    await screen.findByText('Your change is ready for review')
    expect(screen.queryByTestId('packet-versions')).not.toBeInTheDocument()
  })

  it('renders the chain with each instruction and the cumulative cost', async () => {
    respond({
      packet: packet({
        revisionNote: 'and bigger',
        versions: [
          { prDeliveryId: 'd1', version: 1, revisionNote: null, decision: 'superseded', costUsd: 2, costEstimated: false, current: false },
          { prDeliveryId: 'd2', version: 2, revisionNote: 'make it blue', decision: 'superseded', costUsd: 0.5, costEstimated: false, current: false },
          { prDeliveryId: 'd3', version: 3, revisionNote: 'and bigger', decision: 'on_review', costUsd: 0.4, costEstimated: true, current: true },
        ],
        chainCostUsd: 2.9,
        chainCostEstimated: true,
      }),
    })
    renderPage()
    fireEvent.click(await screen.findByText('Earlier versions (3)'))
    expect(screen.getByText('The original build.')).toBeInTheDocument()
    expect(screen.getByText('make it blue')).toBeInTheDocument()
    expect(screen.getByText("you're looking at this one")).toBeInTheDocument()
    expect(screen.getByText('All versions together: ~$2.90')).toBeInTheDocument()
  })

  it('shows drift nudges with their real numbers, as advice', async () => {
    respond({
      packet: packet({
        driftNudges: [
          { code: 'drift.costShare', values: { revisions: 2, revisionCost: '2.10', originalCost: '4.00', share: 53 } },
        ],
      }),
    })
    renderPage()
    expect(await screen.findByTestId('packet-drift-nudges')).toBeInTheDocument()
    expect(screen.getByText(/2.10/)).toBeInTheDocument()
    expect(screen.getByText(/Only a suggestion/i)).toBeInTheDocument()
    // Advisory only: the change request stays available.
    expect(screen.getByTestId('packet-request-changes')).toBeEnabled()
  })

  it('renders no drift block when nothing drifted', async () => {
    respond({})
    renderPage()
    await screen.findByText('Your change is ready for review')
    expect(screen.queryByTestId('packet-drift-nudges')).not.toBeInTheDocument()
  })
})

describe('unfoldInlineNumberedList', () => {
  it('breaks ≥3 inline ordinals into lines, leaves prose and real lists alone', async () => {
    const { unfoldInlineNumberedList } = await import('../../components/review-packet/PacketMarkdown')
    expect(unfoldInlineNumberedList('1. a 2. b 3. c')).toBe('1. a\n2. b\n3. c')
    expect(unfoldInlineNumberedList('Intro: 1. a 2. b 3. c')).toBe('Intro:\n1. a\n2. b\n3. c')
    expect(unfoldInlineNumberedList('only 1. a 2. b')).toBe('only 1. a 2. b')
    expect(unfoldInlineNumberedList('1. a\n2. b\n3. c')).toBe('1. a\n2. b\n3. c')
    expect(unfoldInlineNumberedList('v1.2 ships 3.5 GB and 4.0 more')).toBe('v1.2 ships 3.5 GB and 4.0 more')
  })
})

describe('ReviewPacketPage — what the agent did', () => {
  it('hides the section when nothing was recorded', async () => {
    respond({})
    renderPage()
    await screen.findByText('How it was checked')
    expect(screen.queryByText('What the agent did')).not.toBeInTheDocument()
  })

  it('shows counts by kind and downloads a run export through fetch', async () => {
    respond({ packet: packet({ agentActions: { counts: { read: 12, write: 3, exec: 5, mcp: 0, network: 1 }, total: 21, runIds: ['run-1'] } }) })
    renderPage()
    fireEvent.click(await screen.findByText('What the agent did'))
    expect(screen.getByText('21 actions')).toBeInTheDocument()
    expect(screen.getByTestId('packet-agent-actions-read')).toHaveTextContent('12reads')
    expect(screen.getByTestId('packet-agent-actions-exec')).toHaveTextContent('5commands')
    expect(screen.getByText(/reads are only as complete as each provider/i)).toBeInTheDocument()

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, blob: async () => new Blob(['{}\n']) })
    globalThis.fetch = fetchMock as unknown as typeof fetch
    const createObjectURL = vi.fn(() => 'blob:audit')
    const revokeObjectURL = vi.fn()
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    fireEvent.click(screen.getByTestId('packet-agent-actions-download-csv'))
    await waitFor(() => expect(click).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith('/api/projects/proj-1/jobs/run-1/audit?format=csv')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:audit')
    click.mockRestore()
  })
})

describe('ReviewPacketPage — what to look at (reviewer risk brief)', () => {
  const brief: NonNullable<ReviewPacket['whatToLookAt']> = {
    risks: [
      { ticketId: 1, severity: 'high', area: 'data', whatToLookAt: 'Migration drops a default', ref: 'server/db/migrations.ts:1600' },
      { ticketId: 1, severity: 'medium', area: 'api', whatToLookAt: 'Response field renamed', ref: 'server/api.ts:12' },
    ],
    behaviourChanges: [{ ticketId: 1, what: 'Retries stop after 3 attempts', where: 'src/net/retry.ts:41', userVisible: true }],
    invariantsTouched: [{ ticketId: 1, invariant: 'Queue order is preserved', evidence: 'src/queue.ts:120', status: 'kept' }],
    untested: [{ ticketId: 1, path: 'src/net/retry.ts', why: 'No test exercises the timeout branch' }],
    humanChecks: [{ ticketId: 1, text: 'Confirm the new copy with the product owner' }],
    divergences: [],
    diagnostics: [],
    droppedEntries: 0,
  }

  it('opens with the brief in a fixed order, before measured facts', async () => {
    respond({ packet: packet({ whatToLookAt: brief }) })
    renderPage()
    const section = await screen.findByTestId('packet-what-to-look-at')
    expect(section).toHaveTextContent('What to look at')
    const order = ['brief-risks', 'brief-behaviour', 'brief-invariants', 'brief-untested', 'brief-human-checks']
      .map((id) => screen.getByTestId(id))
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(screen.getAllByTestId('brief-severity').map((chip) => chip.textContent)).toEqual(['High', 'Medium'])
    expect(screen.getByText('server/db/migrations.ts:1600')).toBeInTheDocument()
    expect(screen.getByText('Visible to users')).toBeInTheDocument()
    const checked = screen.getByText('How it was checked')
    expect(section.compareDocumentPosition(checked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders a partial brief and shows the diagnostic when the brief was dropped', async () => {
    respond({ packet: packet({ whatToLookAt: { ...brief, risks: [], behaviourChanges: [], invariantsTouched: [], untested: [], diagnostics: [{ ticketId: 1, message: 'Review brief dropped after the repair turn' }], droppedEntries: 2 } }) })
    renderPage()
    await screen.findByTestId('packet-what-to-look-at')
    expect(screen.queryByTestId('brief-risks')).toBeNull()
    expect(screen.getByTestId('brief-human-checks')).toBeInTheDocument()
    expect(screen.getByTestId('brief-diagnostic')).toHaveTextContent('Review brief dropped after the repair turn')
    expect(screen.getByTestId('brief-dropped')).toHaveTextContent('2 brief entries')
  })

  it('lists the reviewer findings no correction round acted on, labelled by kind, after the human checks', async () => {
    respond({ packet: packet({ whatToLookAt: { ...brief, risks: [], reviewNotes: [
      { ticketId: 1, kind: 'advice', issue: 'Consider naming the export value.', reason: 'the reviewer marked it as advice' },
      { ticketId: 1, kind: 'out-of-scope', issue: 'Add a CLI flag in a follow-up.', reason: null },
      { ticketId: 1, kind: 'future-kind', issue: 'Something newer Core reports.', reason: null },
    ] } }) })
    renderPage()
    const notes = await screen.findByTestId('brief-review-notes')
    expect(notes).toHaveTextContent('Reviewer notes, not acted on')
    expect(screen.getAllByTestId('brief-review-note').map((item) => item.textContent)).toEqual([
      'AdviceConsider naming the export value.', 'Out of scopeAdd a CLI flag in a follow-up.', 'NoteSomething newer Core reports.',
    ])
    expect(screen.getByTestId('brief-human-checks').compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('is hidden entirely without a brief', async () => {
    respond({ packet: packet({ whatToLookAt: null }) })
    renderPage()
    await screen.findByText('Your change is ready for review')
    expect(screen.queryByTestId('packet-what-to-look-at')).toBeNull()
  })
})
