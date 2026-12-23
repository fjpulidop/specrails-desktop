import { beforeEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { render, screen, fireEvent, act, waitFor, within } from '../../../../test-utils'
import { AgentRuntimeSettingsSection } from '../AgentRuntimeSettingsSection'
import { formatVerificationCommand, parseVerificationCommand, type ProjectChecks } from '../../lib/agent-runtime'
import type { DesktopProject } from '../../../../hooks/useDesktop'

const desktop = vi.hoisted(() => ({ activeProjectId: 'p1' as string | null, projects: [] as DesktopProject[] }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => desktop }))
const defaults = (): ProjectChecks => ({ verification: [], setup: [] })
const snapshot = (config = defaults(), runtimeAvailable = true, configured = false) => ({ config, configured, runtimeAvailable })
const response = (data: unknown, ok = true) => ({ ok, json: async () => data }) as Response
const suggestions = { repositories: [{ id: 'primary-p1', name: 'App' }], suggestions: [{ repositoryId: 'primary-p1', command: 'npm', args: ['test'], reason: 'package.json test script "test"' }] }
function mockServer(options: { detected?: unknown; configured?: boolean; config?: ProjectChecks; suggestions?: unknown; runtimeAvailable?: boolean; save?: (init: RequestInit) => Promise<Response> } = {}) {
  global.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/verification-suggestions')) return response(options.suggestions ?? suggestions)
    if (String(url).includes('/providers/detected')) return response(options.detected ?? { detected: [], providers: {} })
    if (init?.method === 'PUT' && options.save) return options.save(init)
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as Partial<ProjectChecks>
      return response(snapshot({ verification: body.verification ?? [], setup: body.setup ?? [] }, options.runtimeAvailable ?? true, true))
    }
    return response(snapshot(options.config ?? defaults(), options.runtimeAvailable ?? true, options.configured ?? false))
  })
}
const putBodies = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init?.body)) as ProjectChecks)
beforeEach(() => {
  vi.clearAllMocks()
  desktop.activeProjectId = 'p1'
  desktop.projects = [{ id: 'p1', name: 'App', path: '/app', added_at: '' }] as DesktopProject[]
  mockServer()
})

describe('AgentRuntimeSettingsSection', () => {
  it('preserves distinct identical checks and their metadata when relabeling and reordering', async () => {
    const config = defaults()
    config.verification = [
      { repositoryId: 'primary-p1', key: 'first', label: 'First', command: 'npm', args: ['test'], cwd: 'src', env: { CI: 'true' }, timeoutMs: 1234, policy: { reuse: 'never' } },
      { repositoryId: 'primary-p1', key: 'second', label: 'Second', command: 'npm', args: ['test'], cwd: 'other', timeoutMs: 4321 },
    ]
    mockServer({ config, configured: true })
    const user = userEvent.setup()
    render(<AgentRuntimeSettingsSection />)
    const label = (await screen.findAllByLabelText('Check label (optional)'))[0]
    await user.clear(label); await user.type(label, 'Renamed')
    await user.click(screen.getByRole('button', { name: 'Move down 1' }))
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    const saved = putBodies().at(-1)!
    expect(saved.verification).toEqual([config.verification[1], { ...config.verification[0], label: 'Renamed' }])
    // Only the checks travel: the server reads `verification` and `setup` and nothing else.
    expect(Object.keys(saved).sort()).toEqual(['setup', 'verification'])
  })

  it('edits verification rows as command lines, detects more on request and rejects unterminated quotes', async () => {
    const user = userEvent.setup()
    render(<AgentRuntimeSettingsSection />)
    const line = await screen.findByDisplayValue('npm test')
    fireEvent.change(line, { target: { value: 'npm run "type check' } })
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('unterminated quote')
    expect(putBodies()).toHaveLength(0)
    fireEvent.change(line, { target: { value: 'npm run typecheck -- --strict' } })
    await user.click(screen.getByRole('button', { name: 'Add command' }))
    const lines = screen.getAllByLabelText('Command')
    fireEvent.change(lines[1], { target: { value: 'node --test "spec dir/a.test.js"' } })
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    await screen.findByText('Runtime settings saved')
    expect(putBodies().at(-1)?.verification).toEqual([
      { repositoryId: 'primary-p1', command: 'npm', args: ['run', 'typecheck', '--', '--strict'] },
      { repositoryId: 'primary-p1', command: 'node', args: ['--test', 'spec dir/a.test.js'] },
    ])
    await user.click(screen.getByRole('button', { name: 'Detect project checks' }))
    expect(await screen.findByDisplayValue('npm test')).toBeInTheDocument()
    expect(screen.getAllByLabelText('Command')).toHaveLength(3)
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[0])
    expect(screen.getAllByLabelText('Command')).toHaveLength(2)
  })

  it('reports server validation errors without losing the draft and offers load retry', async () => {
    const user = userEvent.setup()
    const save = vi.fn<() => Promise<Response>>()
    mockServer({ configured: true, save })
    const view = render(<AgentRuntimeSettingsSection />)
    await screen.findByRole('button', { name: 'Save runtime settings' })
    save.mockResolvedValueOnce(response({ message: 'Role developer requires a model' }, false))
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Role developer requires a model')
    save.mockResolvedValueOnce(response({ error: 'invalid_runtime_config' }, false))
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid_runtime_config')
    save.mockRejectedValueOnce(new Error('Network offline'))
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Network offline')

    view.unmount()
    // The section also mounts useProviderDetection (one /api/providers/detected call) — answer it neutrally.
    vi.mocked(fetch).mockReset().mockImplementation(async (url: string) => String(url).includes('/providers/detected') ? response({ detected: [], providers: {} }) : response({}, false))
    render(<AgentRuntimeSettingsSection />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load runtime settings')
    mockServer({ runtimeAvailable: false, configured: true })
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('button', { name: 'Save runtime settings' })).toBeInTheDocument()
  })

  it('binds pending saves to their project and ignores a response after switching projects', async () => {
    const user = userEvent.setup()
    let finish!: (response: Response) => void
    mockServer({ configured: true, save: () => new Promise((resolve) => { finish = resolve }) })
    const { rerender } = render(<AgentRuntimeSettingsSection />)
    await screen.findByRole('button', { name: 'Save runtime settings' })
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    desktop.activeProjectId = 'p2'
    rerender(<AgentRuntimeSettingsSection />)
    await screen.findByRole('button', { name: 'Save runtime settings' })
    await act(async () => finish(response(snapshot(defaults(), true, true))))
    expect(screen.queryByText('Runtime settings saved')).not.toBeInTheDocument()
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PUT').map(([url]) => url)).toEqual(['/api/projects/p1/agent-runtime/config'])
    desktop.activeProjectId = 'p1'
    rerender(<AgentRuntimeSettingsSection />)
    expect(screen.getByRole('button', { name: 'Save runtime settings' })).toBeInTheDocument()
  })

  it('round-trips command lines with quoted arguments', () => {
    expect(formatVerificationCommand({ command: 'npm', args: ['run', 'test', '--', 'a b'] })).toBe('npm run test -- "a b"')
    expect(parseVerificationCommand('npm run test -- "a b"')).toEqual({ command: 'npm', args: ['run', 'test', '--', 'a b'] })
    expect(parseVerificationCommand('  ')).toBeNull()
    expect(parseVerificationCommand('node "unterminated')).toBeNull()
    expect(parseVerificationCommand('echo "quote \\" inside"')).toEqual({ command: 'echo', args: ['quote " inside'] })
  })

  it('holds only the project\'s checks: no agent, model or provider controls', async () => {
    render(<AgentRuntimeSettingsSection />)
    expect(await screen.findByDisplayValue('npm test')).toBeInTheDocument()
    expect(screen.queryByLabelText('Model')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Provider')).not.toBeInTheDocument()
    expect(screen.getByText('The checks that verify a Spec in each repository, and the setup commands that run before them.')).toBeInTheDocument()
  })

  it('edits setup commands below verification with the same row editor, no detection, and saves them as `setup`', async () => {
    const user = userEvent.setup()
    mockServer({ configured: true })
    render(<AgentRuntimeSettingsSection />)
    await screen.findByRole('button', { name: 'Save runtime settings' })
    const setup = screen.getByTestId('setup-commands')
    expect(screen.getByRole('heading', { name: 'Setup commands' })).toBeInTheDocument()
    expect(setup).toHaveTextContent('Idempotent commands Core runs before every verification')
    expect(setup).toHaveTextContent('No setup commands')
    // Detection belongs to verification only: one detect button, outside the setup editor.
    expect(screen.getAllByRole('button', { name: 'Detect project checks' })).toHaveLength(1)
    expect(setup.querySelector('button[aria-label]')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Add setup command' }))
    await user.click(screen.getByRole('button', { name: 'Add setup command' }))
    const lines = screen.getAllByLabelText('Setup command')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toHaveAttribute('placeholder', 'npx playwright install chromium')
    fireEvent.change(lines[0], { target: { value: 'npx playwright install "chromium' } })
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Setup command is empty or has an unterminated quote')
    expect(putBodies()).toHaveLength(0)

    fireEvent.change(lines[0], { target: { value: 'npx playwright install chromium' } })
    fireEvent.change(lines[1], { target: { value: 'npm ci' } })
    const labels = screen.getAllByLabelText('Setup label (optional)')
    await user.type(labels[1], 'Dependencies')
    await user.click(screen.getByRole('button', { name: 'Move setup command up 2' }))
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    await screen.findByText('Runtime settings saved')
    const saved = putBodies().at(-1)!
    expect(saved.setup).toEqual([
      { repositoryId: 'primary-p1', label: 'Dependencies', command: 'npm', args: ['ci'] },
      { repositoryId: 'primary-p1', command: 'npx', args: ['playwright', 'install', 'chromium'] },
    ])
    expect(saved.verification).toEqual([])
    expect(screen.getByTestId('runtime-save-pill')).toHaveAttribute('data-unsaved', 'false')

    await user.click(within(setup).getAllByRole('button', { name: 'Remove' })[0]) // first row's Remove
    expect(screen.getAllByLabelText('Setup command')).toHaveLength(1)
    expect(screen.getByDisplayValue('npx playwright install chromium')).toBeInTheDocument()
    expect(screen.getByTestId('runtime-save-pill')).toHaveAttribute('data-unsaved', 'true')
  })

  it('loads saved setup rows without touching verification rows and keeps per-entry metadata on save', async () => {
    const user = userEvent.setup()
    const config = defaults()
    config.verification = [{ repositoryId: 'primary-p1', command: 'npm', args: ['test'] }]
    config.setup = [{ repositoryId: 'primary-p1', key: 'browsers', label: 'Browsers', command: 'npx', args: ['playwright', 'install'], timeoutMs: 600000 }]
    mockServer({ config, configured: true })
    render(<AgentRuntimeSettingsSection />)
    expect(await screen.findByDisplayValue('npx playwright install')).toBeInTheDocument()
    expect(screen.getAllByLabelText('Command')).toHaveLength(1)
    expect(screen.getAllByLabelText('Setup command')).toHaveLength(1)
    expect(screen.queryByText('No setup commands', { exact: false })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Setup command'), { target: { value: 'npx playwright install chromium' } })
    await user.click(screen.getByRole('button', { name: 'Save runtime settings' }))
    await screen.findByText('Runtime settings saved')
    const saved = putBodies().at(-1)!
    expect(saved.setup).toEqual([{ repositoryId: 'primary-p1', key: 'browsers', label: 'Browsers', command: 'npx', args: ['playwright', 'install', 'chromium'], timeoutMs: 600000 }])
    expect(saved.verification).toEqual(config.verification)
  })

  describe('checks that came from elsewhere and nobody accepted here', () => {
    const run = (word: string) => ({ repositoryId: 'primary-p1', command: 'npm', args: [word] })
    const waitingFor = (id: string, word: string) => ({ ...snapshot({ verification: [run(word)], setup: [] }, true, true),
      waiting: { id, from: { computer: 'Studio' }, inUse: { verification: [run('test')], setup: [] }, commands: [{ list: 'verification', line: `npm ${word}` }] } })

    it('shows the new ones, where they came from and what runs meanwhile, and accepts exactly the ones that were read', async () => {
      const user = userEvent.setup(), accepted: unknown[] = []
      let now: ReturnType<typeof snapshot> = waitingFor('w1', 'lint'), next = now
      global.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (!String(url).endsWith('/accept')) return response(now)
        accepted.push(JSON.parse(String(init?.body)))
        if (now === next) { next = snapshot(now.config, true, true); return response(next) }
        now = next
        return { ...response({ error: 'checks_changed' }, false), status: 409 } as Response
      })
      render(<AgentRuntimeSettingsSection />)
      const waiting = await screen.findByTestId('checks-waiting')
      expect(waiting).toHaveTextContent('New commands from Studio')
      expect(within(waiting).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['npm lint', 'npm test'])
      // The editor has the new ones, which are what the other computers have too.
      expect(screen.getByLabelText('Command')).toHaveValue('npm lint')
      // Others came while the person was reading: nothing is accepted, and those are shown.
      next = waitingFor('w2', 'deploy')
      await user.click(screen.getByTestId('checks-accept'))
      expect(await within(waiting).findByRole('alert')).toHaveTextContent('They changed while you were reading them')
      await waitFor(() => expect(screen.getByLabelText('Command')).toHaveValue('npm deploy'))
      await user.click(screen.getByTestId('checks-accept'))
      await waitFor(() => expect(screen.queryByTestId('checks-waiting')).not.toBeInTheDocument())
      expect(accepted).toEqual([{ id: 'w1' }, { id: 'w2' }])
      expect(putBodies()).toEqual([])
    })

    it('goes on with the ones that run here by writing them again, for every computer', async () => {
      const user = userEvent.setup()
      global.fetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => response(init?.method === 'PUT' ? snapshot(JSON.parse(String(init.body)) as ProjectChecks, true, true) : waitingFor('w1', 'lint')))
      render(<AgentRuntimeSettingsSection />)
      await user.click(await screen.findByTestId('checks-keep'))
      await waitFor(() => expect(screen.queryByTestId('checks-waiting')).not.toBeInTheDocument())
      expect(putBodies()).toEqual([{ verification: [run('test')], setup: [] }])
      expect(screen.getByLabelText('Command')).toHaveValue('npm test')
    })
  })
})
