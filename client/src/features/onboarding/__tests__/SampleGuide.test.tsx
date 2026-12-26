import { act } from 'react'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '../../../test-utils'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { specSummariesStore } from '../../specs/lib/spec-summaries-store'
import type { SpecSummary } from '../../specs/lib/spec-record'
import { SampleGuide } from '../components/SampleGuide'
import { SAMPLE_GUIDE_KEY } from '../lib/sample-guide-state'
import { tourRunning } from '../lib/tour-model'
import { NOT_READY, WITH_SAMPLE } from './fixtures'
import type { SampleStatus } from '../lib/sample-model'

let uiMode: 'kanban' | 'agent' = 'kanban'
let status: SampleStatus | null = WITH_SAMPLE
let activeProjectId: string | null = 'sample-p'
const fetchSampleStatus = vi.fn()
const launchFirstSpec = vi.fn()
const removeSampleProject = vi.fn()
const refreshProjects = vi.fn().mockResolvedValue(undefined)

vi.mock('../lib/sample-api', async (importActual) => ({
  ...(await importActual<typeof import('../lib/sample-api')>()),
  fetchSampleStatus: (...args: unknown[]) => fetchSampleStatus(...args),
  launchFirstSpec: (...args: unknown[]) => launchFirstSpec(...args),
  removeSampleProject: (...args: unknown[]) => removeSampleProject(...args),
}))
vi.mock('../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ activeProjectId, refreshProjects, projects: [], setActiveProjectId: vi.fn() }),
}))
vi.mock('../../../context/UiModeContext', async (importActual) => ({
  ...(await importActual<typeof import('../../../context/UiModeContext')>()),
  useUiMode: () => ({ uiMode }),
}))
vi.mock('../../../hooks/useProviderBilling', () => ({ useProviderBilling: () => ({ ready: true, plan: false, metered: true }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

beforeEach(() => {
  localStorage.clear()
  specSummariesStore.reset()
  uiMode = 'kanban'
  status = WITH_SAMPLE
  activeProjectId = 'sample-p'
  fetchSampleStatus.mockReset().mockImplementation(async () => status)
  launchFirstSpec.mockReset().mockResolvedValue({ ok: true })
  removeSampleProject.mockReset().mockResolvedValue(undefined)
  refreshProjects.mockClear()
})
afterEach(() => { localStorage.clear() })

async function setup() {
  const onAddProject = vi.fn()
  const user = userEvent.setup()
  render(<SampleGuide onAddProject={onAddProject} />)
  return { onAddProject, user }
}

describe('SampleGuide: exactly three steps', () => {
  it('walks spec -> rail -> review and ends with "Now add your own project"', async () => {
    const { user, onAddProject } = await setup()
    expect(await screen.findByTestId('sample-guide')).toHaveAttribute('data-step', 'spec')
    expect(screen.getByTestId('sample-step-count')).toHaveTextContent('Step 1 of 3')
    expect(screen.getByTestId('sample-back')).toBeDisabled()

    await user.click(screen.getByTestId('sample-next'))
    expect(screen.getByTestId('sample-guide')).toHaveAttribute('data-step', 'rail')
    expect(screen.getByTestId('sample-step-count')).toHaveTextContent('Step 2 of 3')

    await user.click(screen.getByTestId('sample-next'))
    expect(screen.getByTestId('sample-guide')).toHaveAttribute('data-step', 'review')
    expect(screen.getByTestId('sample-step-count')).toHaveTextContent('Step 3 of 3')
    expect(screen.queryByTestId('sample-next')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('sample-add-own'))
    expect(onAddProject).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('sample-pill')).toBeInTheDocument()
  })

  it('only shows for the sample project', async () => {
    activeProjectId = 'someone-else'
    await setup()
    await waitFor(() => expect(fetchSampleStatus).toHaveBeenCalled())
    expect(screen.queryByTestId('sample-guide')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sample-pill')).not.toBeInTheDocument()
  })

  it('stays out of Mission, where it has nothing to point at', async () => {
    uiMode = 'agent'
    await setup()
    await waitFor(() => expect(fetchSampleStatus).toHaveBeenCalled())
    expect(screen.queryByTestId('sample-guide')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sample-pill')).not.toBeInTheDocument()
  })

  it('waits for the guided tour to end', async () => {
    tourRunning.set(true)
    await setup()
    await waitFor(() => expect(fetchSampleStatus).toHaveBeenCalled())
    expect(screen.queryByTestId('sample-guide')).not.toBeInTheDocument()
    act(() => { tourRunning.set(false) })
    expect(await screen.findByTestId('sample-guide')).toBeInTheDocument()
  })

  it('is dismissible (button and Escape), collapses to a pill and remembers it per viewer', async () => {
    const { user } = await setup()
    await user.click(await screen.findByTestId('sample-dismiss'))
    expect(screen.queryByTestId('sample-guide')).not.toBeInTheDocument()
    expect(screen.getByTestId('sample-pill')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(SAMPLE_GUIDE_KEY) as string)).toMatchObject({ projectId: 'sample-p', done: true })

    await user.click(screen.getByTestId('sample-show-guide'))
    expect(await screen.findByTestId('sample-guide')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.click(screen.getByTestId('sample-next'))
    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('sample-guide')).not.toBeInTheDocument()
  })

  it('sits at the foot of the workspace, leaving the bottom-right corner to toasts and the agent chat button', async () => {
    const { user } = await setup()
    const guide = await screen.findByTestId('sample-guide')
    expect(guide.className).toContain('left-[calc(var(--sidebar-width')
    expect(guide.className).not.toMatch(/(^|\s)right-/)
    expect(screen.getByTestId('sample-step-count').className).not.toContain('uppercase')
    await user.click(screen.getByTestId('sample-dismiss'))
    const pill = screen.getByTestId('sample-pill')
    expect(pill.className).toContain('left-[calc(var(--sidebar-width')
    expect(pill.className).not.toMatch(/(^|\s)right-/)
  })

  it('starts collapsed when this viewer already finished the guide', async () => {
    localStorage.setItem(SAMPLE_GUIDE_KEY, JSON.stringify({ projectId: 'sample-p', step: 2, done: true, launched: true }))
    await setup()
    expect(await screen.findByTestId('sample-pill')).toBeInTheDocument()
    expect(screen.queryByTestId('sample-guide')).not.toBeInTheDocument()
  })
})

describe('SampleGuide: run the first spec', () => {
  async function toRail() {
    const ctx = await setup()
    await ctx.user.click(await screen.findByTestId('sample-next'))
    return ctx
  }

  it('builds the first spec alone and states the cost first', async () => {
    const { user } = await toRail()
    expect(screen.getByTestId('sample-cost')).toHaveTextContent(/≈ \$0\.50–\$2/)
    expect(screen.getByTestId('sample-cost')).toHaveTextContent(/estimate/i)
    await user.click(screen.getByTestId('run-first-spec'))
    await waitFor(() => expect(launchFirstSpec).toHaveBeenCalledTimes(1))
    expect(launchFirstSpec).toHaveBeenCalledWith('sample-p', 11, expect.objectContaining({ provider: 'claude', model: 'sonnet' }))
    expect(await screen.findByTestId('sample-launched')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(SAMPLE_GUIDE_KEY) as string)).toMatchObject({ launched: true })
    expect(screen.queryByTestId('run-first-spec')).not.toBeInTheDocument()
  })

  it('follows the first spec once it is started, wherever it was started from', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ records: [{ id: 11, state: 'building' }] }), { headers: { 'content-type': 'application/json' } })) as typeof fetch
    await toRail()
    const says = () => screen.getByTestId('sample-launched')
    expect(await screen.findByText(/^Started\. It takes about 5–12 min/)).toBe(says())
    const becomes = (state: SpecSummary['state']) => act(() => { specSummariesStore.apply('sample-p', { id: 11, state } as SpecSummary) })
    becomes('stopped')
    expect(says()).toHaveTextContent('It stopped before it was finished. Open the Spec to see why and go on.')
    becomes('delivered')
    expect(says()).toHaveTextContent('Delivered: each criterion has its proof. Open the Spec to see it.')
    expect(launchFirstSpec).not.toHaveBeenCalled()
  })

  it('falls back to a recorded run, honestly labelled, when no provider is ready (and never launches)', async () => {
    status = NOT_READY
    const { user } = await toRail()
    expect(screen.queryByTestId('run-first-spec')).not.toBeInTheDocument()
    expect(screen.getByTestId('sample-fallback')).toHaveTextContent(/recording: nothing runs and nothing is charged/i)
    await user.click(screen.getByTestId('watch-recording'))
    expect(await screen.findByTestId('recorded-run-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('recording-badge')).toBeInTheDocument()
    expect(launchFirstSpec).not.toHaveBeenCalled()
  })

  it('re-probes providers on "Check again" and switches to the real run once one is ready', async () => {
    status = NOT_READY
    const { user } = await toRail()
    status = WITH_SAMPLE
    await user.click(screen.getByTestId('recheck-providers'))
    expect(fetchSampleStatus).toHaveBeenLastCalledWith({ refresh: true })
    expect(await screen.findByTestId('run-first-spec')).toBeInTheDocument()
  })

  it('reports a refused launch without losing the call to action', async () => {
    launchFirstSpec.mockResolvedValueOnce({ ok: false, code: 'over_budget' })
    const { user } = await toRail()
    await user.click(screen.getByTestId('run-first-spec'))
    expect(await screen.findByTestId('sample-run-error')).toHaveTextContent(/limit/i)
    expect(screen.getByTestId('run-first-spec')).toBeEnabled()
  })
})

describe('SampleGuide: remove the sample', () => {
  it('unregisters but keeps the folder by default', async () => {
    const { user } = await setup()
    await user.click(await screen.findByTestId('sample-dismiss'))
    await user.click(screen.getByTestId('sample-remove'))
    expect(await screen.findByTestId('remove-sample-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('remove-sample-delete-folder')).not.toBeChecked()
    await user.click(screen.getByTestId('remove-sample-confirm'))
    await waitFor(() => expect(removeSampleProject).toHaveBeenCalledWith(false))
    expect(refreshProjects).toHaveBeenCalled()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.any(String), { id: 'project-removed-sample-p' }))
  })

  it('deleting the folder is a separate, explicit, irreversible choice', async () => {
    const { user } = await setup()
    await user.click(await screen.findByTestId('sample-dismiss'))
    await user.click(screen.getByTestId('sample-remove'))
    await user.click(await screen.findByTestId('remove-sample-delete-folder'))
    expect(screen.getByText(/cannot be undone/i)).toBeInTheDocument()
    expect(screen.getByTestId('remove-sample-confirm')).toHaveTextContent(/delete folder/i)
    await user.click(screen.getByTestId('remove-sample-confirm'))
    await waitFor(() => expect(removeSampleProject).toHaveBeenCalledWith(true))
  })

  it('shows the failure and keeps the dialog open', async () => {
    removeSampleProject.mockRejectedValueOnce(new Error('boom'))
    const { user } = await setup()
    await user.click(await screen.findByTestId('sample-dismiss'))
    await user.click(screen.getByTestId('sample-remove'))
    await user.click(await screen.findByTestId('remove-sample-confirm'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('remove-sample-dialog')).toBeInTheDocument()
  })
})

describe('SampleGuide: narrow windows', () => {
  it('subtracts the sidebar from its width so the card never overflows the viewport', async () => {
    await setup()
    const card = await screen.findByTestId('sample-guide')
    expect(card.className).toContain('w-[min(22rem,calc(100vw-var(--sidebar-width,2.75rem)-2rem))]')
  })
})
