import { beforeEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { act, render, screen, waitFor } from '../../../../test-utils'

vi.mock('../../../../lib/api', () => ({ getApiBase: () => '/api/projects/p1' }))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects: [], activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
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

beforeEach(() => { vi.clearAllMocks(); ws.handlers.clear() })

describe('ProjectAgentInstructionsSection', () => {
  it('shows the inherited global instructions and where the file lives (outside the repositories)', async () => {
    serve(view({ global: 'Answer in Spanish.', effective: 'app' }))
    render(<ProjectAgentInstructionsSection />)
    expect(await screen.findByTestId('project-agent-instructions-effective')).toHaveTextContent('The global instructions')
    expect(screen.getByTestId('project-agent-instructions-mode-inherit')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('project-agent-instructions-inherited')).toHaveTextContent('Answer in Spanish.')
    expect(screen.getByText('This project uses the instructions from Settings ▸ AI providers ▸ Mission agent:')).toBeInTheDocument()
    expect(screen.getByTestId('project-agent-instructions-file')).toHaveTextContent(FILE)
    await userEvent.click(screen.getByRole('button', { name: 'Edit global instructions' }))
    expect(openAppSettings).toHaveBeenCalledWith('specrailsAgents', 'missionAgent')
    expect(screen.getByTestId('project-agent-instructions-save')).toBeDisabled()
  })

  it('writes the project\'s own instructions, starting from the global ones', async () => {
    const server = serve(view({ global: 'Answer in Spanish.', effective: 'app' }))
    render(<ProjectAgentInstructionsSection />)
    await userEvent.click(await screen.findByTestId('project-agent-instructions-mode-own'))
    const save = screen.getByTestId('project-agent-instructions-save')
    expect(save).toBeDisabled()
    expect(screen.getByText('Write the instructions, or choose Use global.')).toBeInTheDocument()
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

  it('going back to the global ones confirms before deleting the project\'s text', async () => {
    const server = serve(view({ instructions: 'Tests first.', updatedAt: '2026-12-04T10:00:00.000Z', global: 'Global', effective: 'project' }))
    render(<ProjectAgentInstructionsSection />)
    expect(await screen.findByTestId('project-agent-instructions-text')).toHaveValue('Tests first.')
    await userEvent.click(screen.getByTestId('project-agent-instructions-mode-inherit'))
    await userEvent.click(screen.getByTestId('project-agent-instructions-save'))
    expect(await screen.findByText('Stop using this project\'s instructions?')).toBeInTheDocument()
    expect(server.puts).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Delete and use global' }))
    await waitFor(() => expect(server.puts).toEqual([{ instructions: '' }]))
    await waitFor(() => expect(screen.getByTestId('project-agent-instructions-effective')).toHaveTextContent('The global instructions'))
  })

  it('blocks saving over the limit and discards edits', async () => {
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

  it('refreshes when the instructions change elsewhere (the MCP) for this project only', async () => {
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
