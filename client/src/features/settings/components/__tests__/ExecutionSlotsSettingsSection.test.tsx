import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../../test-utils'

vi.mock('../../../../lib/api', () => ({ getApiBase: () => '/api/projects/p1' }))
vi.mock('../../../../lib/origin', () => ({ API_ORIGIN: '' }))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [], activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { ProjectExecutionSlotsSection, draftToSetting } from '../ExecutionSlotsSettingsSection'

function respond(settings: unknown, options: { available?: boolean; patch?: { ok: boolean; body?: unknown } } = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    if (String(url).startsWith('/api/execution-slots')) return { ok: true, json: async () => ({ available: options.available ?? true, classes: [] }) } as Response
    if (!init?.method) return { ok: true, json: async () => settings } as Response
    const patch = options.patch ?? { ok: true, body: { ok: true, settings: { executionSlots: JSON.parse(String(init.body)).executionSlots } } }
    return { ok: patch.ok, status: patch.ok ? 200 : 400, json: async () => patch.body ?? {} } as Response
  }) as typeof fetch
  return calls
}

beforeEach(() => vi.clearAllMocks())

describe('ProjectExecutionSlotsSection', () => {
  it('is collapsed and off by default; the heavy preset adds one machine-wide slot', async () => {
    const calls = respond({ executionSlots: [] })
    render(<ProjectExecutionSlotsSection />)
    const toggle = await screen.findByTestId('execution-slots-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('execution-slots-add-heavy')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByTestId('execution-slots-empty')).toBeInTheDocument()
    expect((screen.getByTestId('execution-slots-save') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('execution-slots-add-heavy'))
    expect((screen.getByTestId('execution-slot-name-0') as HTMLInputElement).value).toBe('heavy')
    expect(screen.getByTestId('execution-slot-machine-0').getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByTestId('execution-slots-add-heavy')).toBeNull()
    fireEvent.click(screen.getByTestId('execution-slots-save'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Work slots saved'))
    const patch = calls.find((call) => call.init?.method === 'PATCH')!
    expect(patch.url).toBe('/api/projects/p1/settings')
    expect(JSON.parse(String(patch.init!.body))).toEqual({ executionSlots: [{ name: 'heavy', capacity: 1, scope: 'machine' }] })
  })

  it('opens on a project that declares classes and edits commands, patterns and the wait', async () => {
    const calls = respond({ executionSlots: [{ name: 'e2e', capacity: 2, scope: 'project', commands: ['suite-runner'], match: ['run e2e *'] }] })
    render(<ProjectExecutionSlotsSection />)
    expect(await screen.findByTestId('execution-slot-0')).toBeInTheDocument()
    expect((screen.getByTestId('execution-slot-commands-0') as HTMLInputElement).value).toBe('suite-runner')
    fireEvent.change(screen.getByTestId('execution-slot-commands-0'), { target: { value: 'suite-runner, other-tool' } })
    fireEvent.change(screen.getByTestId('execution-slot-match-0'), { target: { value: 'run e2e *\n\nrun smoke *' } })
    fireEvent.change(screen.getByTestId('execution-slot-wait-0'), { target: { value: '600' } })
    fireEvent.click(screen.getByTestId('execution-slots-save'))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(JSON.parse(String(calls.find((call) => call.init?.method === 'PATCH')!.init!.body))).toEqual({
      executionSlots: [{ name: 'e2e', capacity: 2, scope: 'project', commands: ['suite-runner', 'other-tool'], match: ['run e2e *', 'run smoke *'], maxWaitSec: 600 }],
    })
  })

  it('refuses a bad class locally, shows a server refusal, and removes a class', async () => {
    const calls = respond({ executionSlots: [] }, { patch: { ok: false, body: { error: 'executionSlots[0].capacity must be an integer from 1 to 16' } } })
    render(<ProjectExecutionSlotsSection />)
    fireEvent.click(await screen.findByTestId('execution-slots-toggle'))
    fireEvent.click(screen.getByTestId('execution-slots-add'))
    fireEvent.change(screen.getByTestId('execution-slot-name-0'), { target: { value: 'Bad Name' } })
    fireEvent.click(screen.getByTestId('execution-slots-save'))
    expect(screen.getByTestId('execution-slots-invalid')).toBeInTheDocument()
    expect(calls.some((call) => call.init?.method === 'PATCH')).toBe(false)
    fireEvent.click(screen.getByTestId('execution-slot-remove-0'))
    expect(screen.queryByTestId('execution-slot-0')).toBeNull()
    fireEvent.click(screen.getByTestId('execution-slots-add-heavy'))
    fireEvent.click(screen.getByTestId('execution-slots-save'))
    await waitFor(() => expect(calls.some((call) => call.init?.method === 'PATCH')).toBe(true))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('says when the installed Core cannot apply them yet', async () => {
    respond({ executionSlots: [{ name: 'heavy', capacity: 1, scope: 'machine' }] }, { available: false })
    render(<ProjectExecutionSlotsSection />)
    expect(await screen.findByTestId('execution-slots-unavailable')).toBeInTheDocument()
  })

  it('maps a draft to the setting the server stores', () => {
    expect(draftToSetting({ name: ' gpu ', capacity: '3', machine: false, commands: 'a b,,c', match: ' x * \n', maxWaitSec: '' }))
      .toEqual({ name: 'gpu', capacity: 3, scope: 'project', commands: ['a', 'b', 'c'], match: ['x *'] })
    expect(draftToSetting({ name: 'gpu', capacity: '17', machine: false, commands: '', match: '', maxWaitSec: '' })).toBeNull()
    expect(draftToSetting({ name: 'gpu', capacity: '1', machine: true, commands: '', match: '', maxWaitSec: '1.5' })).toBeNull()
  })
})
