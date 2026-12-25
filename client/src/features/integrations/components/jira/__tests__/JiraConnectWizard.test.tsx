import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '../../../../../test-utils'
import userEvent from '@testing-library/user-event'

/** Open a Radix select trigger and choose the option with the given name. */
async function pick(trigger: HTMLElement, name: string) {
  const user = userEvent.setup()
  await user.click(trigger)
  await user.click(await screen.findByRole('option', { name }))
}

const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: (m: string) => toastError(m), success: vi.fn() } }))

vi.mock('../../../lib/jira-api', () => ({
  jiraApi: {
    test: vi.fn(),
    discoverProjects: vi.fn(),
    discoverStatuses: vi.fn(),
    connect: vi.fn(),
  },
}))

import { JiraConnectWizard } from '../JiraConnectWizard'
import { jiraApi } from '../../../lib/jira-api'

const api = jiraApi as unknown as Record<string, ReturnType<typeof vi.fn>>

const STATUSES = [
  { id: '10', name: 'To Do', category: 'new' },
  { id: '11', name: 'In Review', category: 'indeterminate' },
  { id: '12', name: 'Done', category: 'done' },
]

/** Generous ceiling for the multi-step wizard walks: the default 1s waitFor
 *  intermittently expires under coverage-instrumented CI load (recurring
 *  flake — 2026-07-21 and 2026-07-27). */
const WAIT = { timeout: 5000 }

/** Walk the wizard through steps 1–2 into the status-map step (step 3). */
async function goToMappingStep() {
  fireEvent.change(screen.getByPlaceholderText(/your-company\.atlassian\.net/i), { target: { value: 'https://acme.atlassian.net' } })
  const tokenInput = document.querySelector('input[type="password"]') as HTMLInputElement
  fireEvent.change(tokenInput, { target: { value: 'tok' } })
  fireEvent.click(screen.getByRole('button', { name: /test connection/i }))
  await waitFor(() => expect(screen.getByTestId('jira-test-ok')).toBeInTheDocument(), WAIT)
  fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
  await waitFor(() => expect(screen.getByTestId('jira-project-list')).toBeInTheDocument(), WAIT)
  fireEvent.click(screen.getByRole('button', { name: /OPS/ }))
  fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
  await waitFor(() => expect(api.discoverStatuses).toHaveBeenCalled(), WAIT)
  // The API resolving is NOT the mapping UI being painted — the callers'
  // very next query is a SYNC getByLabelText, so wait for a mapping row.
  await waitFor(() => expect(screen.getByLabelText('Saved')).toBeInTheDocument(), WAIT)
}

describe('JiraConnectWizard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    toastError.mockClear()
  })

  it('shows the "do it later" affordance only when onSkip is provided, and fires it', () => {
    const onSkip = vi.fn()
    render(<JiraConnectWizard onConnected={vi.fn()} onSkip={onSkip} />)
    const later = screen.getByTestId('jira-later')
    expect(later).toBeInTheDocument()
    fireEvent.click(later)
    expect(onSkip).toHaveBeenCalledTimes(1)
  })

  it('hides the "do it later" affordance when onSkip is absent', () => {
    render(<JiraConnectWizard onConnected={vi.fn()} />)
    expect(screen.queryByTestId('jira-later')).not.toBeInTheDocument()
  })

  it('threads an explicit apiBase into every jiraApi call through the happy path', async () => {
    const apiBase = '/api/projects/proj-99'
    api.test.mockResolvedValue({ ok: true, deployment: 'cloud', displayName: 'Jane' })
    api.discoverProjects.mockResolvedValue({ projects: [{ id: '1', key: 'OPS', name: 'Ops' }] })
    api.discoverStatuses.mockResolvedValue({ statuses: [] })
    api.connect.mockResolvedValue({ connection: {} })
    const onConnected = vi.fn()

    render(<JiraConnectWizard onConnected={onConnected} apiBase={apiBase} />)

    // Step 1 — credentials + test.
    fireEvent.change(screen.getByPlaceholderText(/your-company\.atlassian\.net/i), { target: { value: 'https://acme.atlassian.net' } })
    fireEvent.change(screen.getByPlaceholderText(/you@company\.com/i), { target: { value: 'a@b.com' } })
    const tokenInput = document.querySelector('input[type="password"]') as HTMLInputElement
    fireEvent.change(tokenInput, { target: { value: 'tok' } })
    fireEvent.click(screen.getByRole('button', { name: /test connection/i }))
    await waitFor(() => expect(screen.getByTestId('jira-test-ok')).toBeInTheDocument(), WAIT)
    expect(api.test).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: 'https://acme.atlassian.net' }), apiBase)

    // Step 2 — discover + pick project.
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    await waitFor(() => expect(api.discoverProjects).toHaveBeenCalledWith(expect.any(Object), apiBase), WAIT)
    await waitFor(() => expect(screen.getByTestId('jira-project-list')).toBeInTheDocument(), WAIT)
    fireEvent.click(screen.getByRole('button', { name: /OPS/ }))

    // Step 3 — statuses (auto).
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    await waitFor(() => expect(api.discoverStatuses).toHaveBeenCalledWith(expect.objectContaining({ projectKey: 'OPS' }), apiBase), WAIT)

    // Step 4 — review + connect.
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^connect$/i }))
    await waitFor(() => expect(api.connect).toHaveBeenCalledWith(expect.objectContaining({ jiraProjectKey: 'OPS' }), apiBase), WAIT)
    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1), WAIT)
  })

  it('names each state as the board does, and includes on_review in the connect statusMap when mapped', async () => {
    api.test.mockResolvedValue({ ok: true, deployment: 'cloud', displayName: 'Jane' })
    api.discoverProjects.mockResolvedValue({ projects: [{ id: '1', key: 'OPS', name: 'Ops' }] })
    api.discoverStatuses.mockResolvedValue({ statuses: STATUSES })
    api.connect.mockResolvedValue({ connection: {} })

    render(<JiraConnectWizard onConnected={vi.fn()} />)
    await goToMappingStep()

    expect(screen.getAllByRole('combobox').slice(0, 5).map(field => field.getAttribute('aria-label'))).toEqual(['Saved', 'Being built', 'Delivered', 'Closed', 'Discarded'])
    const delivered = screen.getByRole('combobox', { name: 'Delivered' })
    expect(delivered).toHaveTextContent('Automatic (by category)')
    await pick(delivered, 'In Review')

    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^connect$/i }))
    await waitFor(
      () =>
        expect(api.connect).toHaveBeenCalledWith(
          expect.objectContaining({ statusMap: { on_review: 'In Review' } }),
          undefined
        ),
      WAIT
    )
  })

  it('omits on_review from the connect statusMap when left unmapped', async () => {
    api.test.mockResolvedValue({ ok: true, deployment: 'cloud', displayName: 'Jane' })
    api.discoverProjects.mockResolvedValue({ projects: [{ id: '1', key: 'OPS', name: 'Ops' }] })
    api.discoverStatuses.mockResolvedValue({ statuses: STATUSES })
    api.connect.mockResolvedValue({ connection: {} })

    render(<JiraConnectWizard onConnected={vi.fn()} />)
    await goToMappingStep()

    // Map another state but leave Delivered on the automatic option.
    await pick(screen.getByRole('combobox', { name: 'Saved' }), 'To Do')

    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^connect$/i }))
    await waitFor(
      () => expect(api.connect).toHaveBeenCalledWith(expect.objectContaining({ statusMap: { todo: 'To Do' } }), undefined),
      WAIT
    )
    const sent = api.connect.mock.calls[0][0] as { statusMap: Record<string, string> }
    expect(sent.statusMap).not.toHaveProperty('on_review')
  })

  it('shows the failure inline under the token field and keeps Next disabled when the connection test fails', async () => {
    api.test.mockRejectedValue(new Error('Invalid email or token'))
    render(<JiraConnectWizard onConnected={vi.fn()} />)
    fireEvent.change(screen.getByPlaceholderText(/your-company\.atlassian\.net/i), { target: { value: 'https://acme.atlassian.net' } })
    const tokenInput = document.querySelector('input[type="password"]') as HTMLInputElement
    fireEvent.change(tokenInput, { target: { value: 'bad' } })
    fireEvent.click(screen.getByRole('button', { name: /test connection/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or token')
    expect(tokenInput).toHaveAttribute('aria-invalid', 'true')
    expect(toastError).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /^next$/i })).toBeDisabled()
  })

  it('explains a failed status discovery and recovers To Do options on retry', async () => {
    api.test.mockResolvedValue({ ok: true, deployment: 'cloud', displayName: 'Jane' })
    api.discoverProjects.mockResolvedValue({ projects: [{ id: '1', key: 'OPS', name: 'Ops' }] })
    api.discoverStatuses.mockRejectedValueOnce(new Error('Permission denied')).mockResolvedValue({ statuses: STATUSES })
    render(<JiraConnectWizard onConnected={vi.fn()} />)
    await goToMappingStep()
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load Jira statuses")
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    const user = userEvent.setup()
    await user.click(screen.getByRole('combobox', { name: 'Saved' }))
    expect(await screen.findAllByRole('option')).toHaveLength(4)
  })
})
