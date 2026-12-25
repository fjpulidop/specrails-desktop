import { beforeEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { act, render, screen, waitFor } from '../../../../test-utils'

const desktop = vi.hoisted(() => ({ activeProjectId: 'p1' }))
vi.mock('../../../../lib/api', () => ({ getApiBase: (id = desktop.activeProjectId) => `/api/projects/${id}` }))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [], activeProjectId: desktop.activeProjectId, setActiveProjectId: vi.fn() }),
}))
const ws = vi.hoisted(() => ({ handlers: new Map<string, (msg: unknown) => void>() }))
vi.mock('../../../../hooks/useSharedWebSocket', async () => {
  const { createContext } = await import('react')
  return {
    SharedWebSocketContext: createContext({
      registerHandler: (id: string, fn: (msg: unknown) => void) => ws.handlers.set(id, fn),
      unregisterHandler: (id: string) => ws.handlers.delete(id),
      connectionStatus: 'connected',
    }),
  }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const openAppSettings = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/app-settings-events', () => ({ openAppSettings }))

import { ProjectAgentInstructionsSection, type AgentInstructionsView } from '../ProjectAgentInstructionsSection'

const FILE = '/home/me/.specrails/projects/demo/agent-instructions.md'
const view = (over: Partial<AgentInstructionsView> = {}): AgentInstructionsView => ({
  instructions: '', updatedAt: null, file: FILE, max: 8000, global: '', effective: 'none', ...over,
})

/** A fake of GET/PUT /agent-instructions that keeps the server's state. */
function serve(initial: AgentInstructionsView) {
  let state = initial
  const puts: Array<Record<string, unknown>> = []
  global.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { instructions: string }
      puts.push(body)
      const text = body.instructions.trim()
      state = { ...state, instructions: text, updatedAt: text ? '2026-12-04T10:00:00.000Z' : null, effective: text ? 'project' : state.global ? 'app' : 'none' }
    }
    return new Response(JSON.stringify(state), { status: 200 })
  }) as typeof fetch
  return { puts, set: (next: AgentInstructionsView) => { state = next } }
}

beforeEach(() => { vi.clearAllMocks(); ws.handlers.clear(); desktop.activeProjectId = 'p1' })

describe('ProjectAgentInstructionsSection', () => {
  it('[spec:project-agent-instructions/managed-from-project-settings] shows the inherited app-wide instructions and where the file lives (outside the repositories)', async () => {
    serve(view({ global: 'Answer in Spanish.', effective: 'app' }))
    render(<ProjectAgentInstructionsSection />)
    expect(await screen.findByTestId('project-agent-instructions-effective')).toHaveTextContent('The app-wide instructions')
    expect(screen.getByTestId('project-agent-instructions-mode-inherit')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('project-agent-instructions-inherited')).toHaveTextContent('Answer in Spanish.')
    expect(screen.getByText('This project uses the instructions from Settings ▸ AI providers ▸ Mission agent:')).toBeInTheDocument()
    expect(screen.getByTestId('project-agent-instructions-file')).toHaveTextContent(FILE)
    await userEvent.click(screen.getByRole('button', { name: 'Edit app-wide instructions' }))
    expect(openAppSettings).toHaveBeenCalledWith('specrailsAgents', 'missionAgent')
    expect(screen.getByTestId('project-agent-instructions-save')).toBeDisabled()
  })

  it('[spec:project-agent-instructions/managed-from-project-settings] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] writes the project\'s own instructions, starting from the app-wide ones', async () => {
    const server = serve(view({ global: 'Answer in Spanish.', effective: 'app' }))
    render(<ProjectAgentInstructionsSection />)
    await userEvent.click(await screen.findByTestId('project-agent-instructions-mode-own'))
    const save = screen.getByTestId('project-agent-instructions-save')
    expect(save).toBeDisabled()
    expect(screen.getByText('Write the instructions, or choose Use app-wide.')).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('project-agent-instructions-start-from-global'))
    const textarea = screen.getByTestId('project-agent-instructions-text')
    expect(textarea).toHaveValue('Answer in Spanish.')
    await userEvent.type(textarea, ' Tests first.')
    expect(screen.getByText('31 / 8,000 characters')).toBeInTheDocument()
    await userEvent.click(save)
    await waitFor(() => expect(server.puts).toEqual([{ instructions: 'Answer in Spanish. Tests first.' }]))
    await waitFor(() => expect(screen.getByTestId('project-agent-instructions-effective')).toHaveTextContent('This project\'s instructions'))
    expect(toast.success).toHaveBeenCalledWith('This project now uses its own agent instructions')
    expect(save).toBeDisabled()
  })

  it.each(['Use app-wide', 'empty editor'])('[spec:project-agent-instructions/managed-from-project-settings] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] confirms removal via %s', async (method) => {
    const server = serve(view({ instructions: 'Tests first.', updatedAt: '2026-12-04T10:00:00.000Z', global: 'Global', effective: 'project' }))
    render(<ProjectAgentInstructionsSection />)
    expect(await screen.findByTestId('project-agent-instructions-text')).toHaveValue('Tests first.')
    if (method === 'Use app-wide') await userEvent.click(screen.getByTestId('project-agent-instructions-mode-inherit'))
    else await userEvent.clear(screen.getByTestId('project-agent-instructions-text'))
    await userEvent.click(screen.getByTestId('project-agent-instructions-save'))
    expect(await screen.findByText('Stop using this project\'s instructions?')).toBeInTheDocument()
    expect(server.puts).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Delete and use app-wide' }))
    await waitFor(() => expect(server.puts).toEqual([{ instructions: '' }]))
    await waitFor(() => expect(screen.getByTestId('project-agent-instructions-effective')).toHaveTextContent('The app-wide instructions'))
  })

  it('[spec:project-agent-instructions/managed-from-project-settings] keeps a late save in the project that started it', async () => {
    let finishSave!: (response: Response) => void
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Promise<Response>((resolve) => { finishSave = resolve })
      const instructions = url.includes('/p1/') ? 'First project' : 'Second project'
      return Response.json(view({ instructions, effective: 'project' }))
    })
    global.fetch = fetch as typeof global.fetch
    const { rerender } = render(<ProjectAgentInstructionsSection />)
    const textarea = await screen.findByTestId('project-agent-instructions-text')
    await userEvent.type(textarea, ' edited')
    await userEvent.click(screen.getByTestId('project-agent-instructions-save'))
    expect(fetch).toHaveBeenCalledWith('/api/projects/p1/agent-instructions', expect.objectContaining({ method: 'PUT' }))

    desktop.activeProjectId = 'p2'
    rerender(<ProjectAgentInstructionsSection />)
    await waitFor(() => expect(screen.getByTestId('project-agent-instructions-text')).toHaveValue('Second project'))
    await act(async () => { finishSave(Response.json(view({ instructions: 'First project edited', effective: 'project' }))) })
    expect(screen.getByTestId('project-agent-instructions-text')).toHaveValue('Second project')
  })

  it('[spec:project-agent-instructions/managed-from-project-settings] retries a failed project load without exposing the previous draft, confirmation or save retry', async () => {
    let secondProjectAvailable = false
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' || (url.includes('/p2/') && !secondProjectAvailable)) return Response.json({}, { status: 500 })
      if (url.includes('/p2/')) return Response.json(view({ instructions: 'Second project', effective: 'project' }))
      return Response.json(view({ instructions: 'First project', effective: 'project' }))
    })
    global.fetch = fetch as typeof global.fetch
    const { rerender } = render(<ProjectAgentInstructionsSection />)
    const textarea = await screen.findByTestId('project-agent-instructions-text')
    await userEvent.type(textarea, ' unsaved')
    await userEvent.click(screen.getByTestId('project-agent-instructions-save'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    const retry = toast.error.mock.lastCall?.[1].action.onClick as () => void

    await userEvent.click(screen.getByTestId('project-agent-instructions-mode-inherit'))
    await userEvent.click(screen.getByTestId('project-agent-instructions-save'))
    expect(await screen.findByText("Stop using this project's instructions?")).toBeInTheDocument()
    desktop.activeProjectId = 'p2'
    rerender(<ProjectAgentInstructionsSection />)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the project configuration")
    expect(screen.queryByText("Stop using this project's instructions?")).not.toBeInTheDocument()
    expect(screen.queryByTestId('project-agent-instructions-effective')).not.toBeInTheDocument()
    expect(screen.queryByTestId('project-agent-instructions-text')).not.toBeInTheDocument()
    await act(async () => { retry() })
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1)

    secondProjectAvailable = true
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    // The card's own reload (the header's summary line reads /api/user-environment separately).
    expect(fetch.mock.calls.map(([url]) => url).filter((url) => url.includes('/agent-instructions')).at(-1)).toBe('/api/projects/p2/agent-instructions')
    const recovered = await screen.findByTestId('project-agent-instructions-text')
    expect(recovered).toHaveValue('Second project')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.type(recovered, ' edited')
    expect(screen.getByTestId('project-agent-instructions-save')).toBeEnabled()
  })

  it('[spec:project-agent-instructions/managed-from-project-settings] [spec:project-agent-instructions/instructions-are-bounded-and-validated] blocks saving over the limit and discards edits', async () => {
    serve(view({ instructions: 'Short.', effective: 'project' }))
    render(<ProjectAgentInstructionsSection />)
    const textarea = await screen.findByTestId('project-agent-instructions-text')
    await userEvent.clear(textarea)
    await userEvent.click(textarea)
    await userEvent.paste('x'.repeat(8001))
    expect(textarea).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('project-agent-instructions-save')).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(textarea).toHaveValue('Short.')
  })

  it('[spec:project-agent-instructions/managed-from-project-settings] [spec:project-agent-instructions/read-and-write-over-http] refreshes when the instructions change elsewhere (the MCP) for this project only', async () => {
    const server = serve(view())
    render(<ProjectAgentInstructionsSection />)
    expect(await screen.findByTestId('project-agent-instructions-effective')).toHaveTextContent('No instructions')
    server.set(view({ instructions: 'From the MCP.', effective: 'project' }))
    const handler = ws.handlers.get('project-agent-instructions')!
    await act(async () => { handler({ type: 'project.agent_instructions_changed', projectId: 'other' }) })
    expect(screen.getByTestId('project-agent-instructions-effective')).toHaveTextContent('No instructions')
    await act(async () => { handler({ type: 'project.agent_instructions_changed', projectId: 'p1' }) })
    await waitFor(() => expect(screen.getByTestId('project-agent-instructions-text')).toHaveValue('From the MCP.'))
  })
})
