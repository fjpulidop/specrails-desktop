import { afterEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '../../../../test-utils'
import { MissionAgentSection } from '../MissionAgentSection'

afterEach(() => { vi.unstubAllGlobals() })

function stubSettings(initial: Record<string, unknown>, put: (body: Record<string, unknown>) => Response = () => new Response(JSON.stringify({ ok: true }), { status: 200 })) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'PUT'
    ? put(JSON.parse(String(init.body)))
    : new Response(JSON.stringify(initial), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const puts = (fetchMock: ReturnType<typeof stubSettings>) => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init!.body)))

describe('MissionAgentSection', () => {
  it('[spec:mission-agent-instructions] saves the person\'s instructions and clone folder', async () => {
    const fetchMock = stubSettings({ missionAgentInstructions: '', agentPublicGithubRepos: false, agentCloneRoot: '/home/me/repos', agentCloneRootDefault: '/home/me/repos' })
    render(<MissionAgentSection />)
    const textarea = await screen.findByLabelText('Your instructions')
    expect(screen.getByLabelText('Clone folder')).toHaveAttribute('placeholder', '/home/me/repos')
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    await userEvent.type(textarea, 'Search the kb MCP first.')
    expect(screen.getByText('24 / 8,000 characters')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Clone folder'), '/srv/code')
    await userEvent.click(save)
    await waitFor(() => expect(puts(fetchMock)).toEqual([{ missionAgentInstructions: 'Search the kb MCP first.', agentCloneRoot: '/srv/code' }]))
    await waitFor(() => expect(save).toBeDisabled())
  })

  it('[spec:agent-repository-access] public repositories are off by default and toggle on save', async () => {
    const fetchMock = stubSettings({ agentPublicGithubRepos: false })
    render(<MissionAgentSection />)
    const toggle = await screen.findByRole('switch', { name: 'Public GitHub repositories' })
    expect(toggle).not.toBeChecked()
    expect(screen.getByText(/only repositories of your GitHub account and organizations/)).toBeInTheDocument()
    await userEvent.click(toggle)
    await waitFor(() => expect(puts(fetchMock)).toEqual([{ agentPublicGithubRepos: true }]))
    expect(toggle).toBeChecked()
  })

  it('blocks saving over the limit and reverts a failed toggle', async () => {
    stubSettings({ missionAgentInstructions: 'x'.repeat(8001), agentPublicGithubRepos: false }, () => new Response(JSON.stringify({ error: 'nope' }), { status: 500 }))
    render(<MissionAgentSection />)
    const textarea = await screen.findByLabelText('Your instructions')
    await userEvent.type(textarea, 'y')
    expect(textarea).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    const toggle = screen.getByRole('switch', { name: 'Public GitHub repositories' })
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).not.toBeChecked())
  })
})
