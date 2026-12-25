import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '../../../../test-utils'
import userEvent from '@testing-library/user-event'
import { AddProjectDialog } from '../AddProjectDialog'
import { __resetPrerequisitesCacheForTest } from '../../hooks/usePrerequisites'

const goodPrereqsStatus = {
  ok: true,
  platform: 'darwin' as const,
  prerequisites: [
    { key: 'node', label: 'Node.js', command: 'node', required: true, installed: true, version: 'v20.0.0', minVersion: '18.0.0', meetsMinimum: true, installUrl: '', installHint: '' },
  ],
  missingRequired: [],
}

const missingGitPrereqsStatus = {
  ok: false,
  platform: 'darwin' as const,
  prerequisites: [
    { key: 'node', label: 'Node.js', command: 'node', required: true, installed: true, version: 'v20.0.0', minVersion: '18.0.0', meetsMinimum: true, installUrl: '', installHint: '' },
    { key: 'git', label: 'Git', command: 'git', required: true, installed: false, meetsMinimum: false, installUrl: '', installHint: '' },
  ],
  missingRequired: [
    { key: 'git', label: 'Git', command: 'git', required: true, installed: false, meetsMinimum: false, installUrl: '', installHint: '' },
  ],
}

vi.mock('sonner', () => ({
  toast: {
    promise: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}))

const mockSetActiveProjectId = vi.fn()
const mockAddProject = vi.fn()

vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({
    setActiveProjectId: mockSetActiveProjectId,
    projects: [],
    activeProjectId: null,
    isLoading: false,
    addProject: mockAddProject,
    removeProject: vi.fn(),
  }),
}))

/** URL-aware mock: routes by request URL so call order doesn't matter. */
function mockFetchSequence(opts?: {
  prereqStatus?: typeof goodPrereqsStatus | typeof missingGitPrereqsStatus
  prereqOk?: boolean
  projectResponse?: { ok: boolean; json: () => Promise<unknown> }
}) {
  const prereqStatus = opts?.prereqStatus ?? goodPrereqsStatus
  const prereqOk = opts?.prereqOk ?? true
  const providersResponse = { ok: true, json: async () => ({ claude: true, codex: false }) }

  global.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.includes('/api/available-providers')) return providersResponse
    if (url.includes('/api/setup-prerequisites')) {
      return prereqOk
        ? { ok: true, json: async () => prereqStatus }
        : { ok: false, status: 500, json: async () => ({}) }
    }
    if (opts?.projectResponse) return opts.projectResponse
    return { ok: true, json: async () => ({}) }
  })
}

describe('AddProjectDialog', () => {
  beforeEach(() => {
    mockSetActiveProjectId.mockClear()
    mockAddProject.mockReset()
    mockAddProject.mockResolvedValue({
      project: { id: 'new-proj', name: 'My Project' },
      has_specrails: true,
    })
    vi.clearAllMocks()
    __resetPrerequisitesCacheForTest()
    mockFetchSequence()
  })

  it('clones primary and additional repositories before registering their local paths', async () => {
    const user = userEvent.setup()
    render(<AddProjectDialog open onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('prerequisites-panel')).toHaveAttribute('data-state', 'ok'))
    const originalFetch = global.fetch
    global.fetch = vi.fn(async (input, init) => {
      if (String(input).endsWith('/api/repositories/clone')) {
        const body = JSON.parse(String(init?.body))
        return { ok: true, json: async () => ({ path: body.destination }) } as Response
      }
      return originalFetch(input, init)
    })
    await user.click(screen.getAllByRole('button', { name: 'Clone from GitHub' })[0])
    await user.type(screen.getByRole('textbox', { name: 'GitHub repository' }), 'owner/app')
    await user.type(screen.getByRole('textbox', { name: 'Destination (new folder)' }), '/projects/app')
    await user.click(screen.getByRole('button', { name: 'Clone repository' }))
    await waitFor(() => expect(screen.getByPlaceholderText('/Users/me/my-project')).toHaveValue('/projects/app'))
    expect(mockAddProject).not.toHaveBeenCalled()
    await user.click(screen.getAllByRole('button', { name: 'Clone from GitHub' })[1])
    await user.type(screen.getByRole('textbox', { name: 'GitHub repository' }), 'owner/api')
    await user.type(screen.getByRole('textbox', { name: 'Destination (new folder)' }), '/projects/api')
    await user.click(screen.getByRole('button', { name: 'Clone repository' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Folder 2' })).toHaveValue('/projects/api'))
    await user.click(screen.getByTestId('add-project-submit'))
    await waitFor(() => expect(mockAddProject).toHaveBeenCalledWith('/projects/app', undefined, undefined, [{ path: '/projects/api' }]))
  })

  it('submits primary and additional folders together and clears every root after cancel', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const { rerender } = render(<AddProjectDialog open onClose={onClose} />)
    await waitFor(() => expect(screen.getByTestId('prerequisites-panel')).toHaveAttribute('data-state', 'ok'))
    await user.type(screen.getByPlaceholderText('/Users/me/my-project'), ' /projects/app ')
    await user.type(screen.getByPlaceholderText('My project'), ' Shared product ')
    await user.click(screen.getByRole('button', { name: 'Add folder' }))
    await user.type(screen.getByRole('textbox', { name: 'Folder 2' }), ' /projects/api ')
    await user.click(screen.getByRole('button', { name: 'Add folder' }))
    await user.click(screen.getByTestId('add-project-submit'))
    await waitFor(() => expect(mockAddProject).toHaveBeenCalledWith('/projects/app', 'Shared product', undefined, [{ path: '/projects/api' }]))
    rerender(<AddProjectDialog open={false} onClose={onClose} />)
    rerender(<AddProjectDialog open onClose={onClose} />)
    expect(screen.queryByRole('textbox', { name: 'Folder 2' })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('/Users/me/my-project')).toHaveValue('')
    await user.type(screen.getByPlaceholderText('/Users/me/my-project'), '/cancelled')
    await user.click(screen.getByRole('button', { name: 'Add folder' }))
    await user.type(screen.getByRole('textbox', { name: 'Folder 2' }), '/cancelled-api')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    rerender(<AddProjectDialog open={false} onClose={onClose} />)
    rerender(<AddProjectDialog open onClose={onClose} />)
    expect(screen.getByPlaceholderText('/Users/me/my-project')).toHaveValue('')
    expect(screen.queryByRole('textbox', { name: 'Folder 2' })).not.toBeInTheDocument()
  })

  it('registers a project with explicit code workspaces and clears their draft after success', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<AddProjectDialog open onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('prerequisites-panel')).toHaveAttribute('data-state', 'ok'))
    await user.type(screen.getByPlaceholderText('/Users/me/my-project'), '/projects/skills')
    await user.type(screen.getByRole('textbox', { name: /Folders with the code/ }), 'skills-studio\nskills-service')
    await user.click(screen.getByTestId('add-project-submit'))
    await waitFor(() => expect(mockAddProject).toHaveBeenCalledWith('/projects/skills', undefined, undefined, [], ['skills-studio', 'skills-service']))
    rerender(<AddProjectDialog open={false} onClose={vi.fn()} />)
    rerender(<AddProjectDialog open onClose={vi.fn()} />)
    expect(screen.getByRole('textbox', { name: /Folders with the code/ })).toHaveValue('')
  })

  it('preserves the multi-root draft on server rejection and lets the user remove a conflicting folder', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    mockAddProject.mockRejectedValueOnce(new Error('Repositories overlap'))
    render(<AddProjectDialog open onClose={onClose} />)
    await waitFor(() => expect(screen.getByTestId('prerequisites-panel')).toHaveAttribute('data-state', 'ok'))
    await user.type(screen.getByPlaceholderText('/Users/me/my-project'), '/projects/app')
    await user.click(screen.getByRole('button', { name: 'Add folder' }))
    await user.type(screen.getByRole('textbox', { name: 'Folder 2' }), '/projects/app/nested')
    await user.click(screen.getByTestId('add-project-submit'))
    await waitFor(() => expect(screen.getByTestId('add-project-submit')).toBeEnabled())
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: 'Folder 2' })).toHaveValue('/projects/app/nested')
    await user.click(screen.getByRole('button', { name: 'Remove folder' }))
    await user.click(screen.getByTestId('add-project-submit'))
    await waitFor(() => expect(mockAddProject).toHaveBeenLastCalledWith('/projects/app', undefined))
  })

  it('renders dialog when open=true — shows path input directly', () => {
    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('/Users/me/my-project')).toBeInTheDocument()
  })

  it('does not render dialog when open=false', () => {
    render(<AddProjectDialog open={false} onClose={vi.fn()} />)
    expect(screen.queryByPlaceholderText('/Users/me/my-project')).not.toBeInTheDocument()
  })

  it('shows path and name inputs immediately on open', async () => {
    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    expect(screen.getByPlaceholderText('/Users/me/my-project')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('My project')).toBeInTheDocument()
  })

  it('submit button is disabled when path is empty', async () => {
    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    const addBtn = screen.getByRole('button', { name: /Add project/i })
    expect(addBtn).toBeDisabled()
  })

  it('submit button is enabled when path is filled and prerequisites are healthy', async () => {
    const user = userEvent.setup()
    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    const addBtn = screen.getByRole('button', { name: /Add project/i })
    // Wait for the prereq fetch to settle into ok state
    await waitFor(() => expect(screen.getByTestId('prerequisites-panel')).toHaveAttribute('data-state', 'ok'))
    const pathInput = screen.getByPlaceholderText('/Users/me/my-project')
    await user.type(pathInput, '/some/path')
    expect(addBtn).not.toBeDisabled()
  })

  it('submit button stays disabled when a required tool is missing, even with a valid path', async () => {
    const user = userEvent.setup()
    mockFetchSequence({ prereqStatus: missingGitPrereqsStatus })

    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('prerequisites-panel')).toHaveAttribute('data-state', 'missing'))

    const pathInput = screen.getByPlaceholderText('/Users/me/my-project')
    await user.type(pathInput, '/some/path')

    const addBtn = screen.getByTestId('add-project-submit')
    expect(addBtn).toBeDisabled()
    expect(addBtn).toHaveAttribute('title', expect.stringMatching(/Git is required/i))
  })

  it('clicking "More info" opens the install instructions modal', async () => {
    const user = userEvent.setup()
    mockFetchSequence({ prereqStatus: missingGitPrereqsStatus })

    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('prerequisites-more-info')).toBeInTheDocument())

    await user.click(screen.getByTestId('prerequisites-more-info'))
    expect(screen.getByRole('heading', { name: /install developer tools/i })).toBeInTheDocument()
  })

  it('does not block submit when the prereq fetch errors (server install guard takes over)', async () => {
    const user = userEvent.setup()
    mockFetchSequence({ prereqOk: false })

    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByTestId('prerequisites-panel')).toHaveAttribute('data-state', 'error'))

    const pathInput = screen.getByPlaceholderText('/Users/me/my-project')
    await user.type(pathInput, '/some/path')
    expect(screen.getByTestId('add-project-submit')).not.toBeDisabled()
  })

  it('successful submit calls API and closes dialog', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()

    render(<AddProjectDialog open={true} onClose={onClose} />)
    const pathInput = screen.getByPlaceholderText('/Users/me/my-project')
    await user.type(pathInput, '/some/path')
    const addBtn = screen.getByRole('button', { name: /Add project/i })
    await user.click(addBtn)

    await waitFor(() => {
      expect(mockAddProject).toHaveBeenCalledWith('/some/path', undefined)
      expect(onClose).toHaveBeenCalled()
    })
    const { toast } = await import('sonner')
    expect(toast.success).toHaveBeenCalledWith('Project added: My Project', { id: 'project-added-new-proj' })
  })

  it('error response shows toast.error', async () => {
    const user = userEvent.setup()
    const { toast } = await import('sonner')
    mockAddProject.mockRejectedValueOnce(new Error('Path not found'))

    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    const pathInput = screen.getByPlaceholderText('/Users/me/my-project')
    await user.type(pathInput, '/bad/path')
    const addBtn = screen.getByRole('button', { name: /Add project/i })
    await user.click(addBtn)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to add project', expect.objectContaining({ description: 'Path not found' }))
    })
  })

  it('has_specrails=false no longer opens any wizard — silent add closes the dialog', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    mockAddProject.mockResolvedValueOnce({
      project: { id: 'new-proj', name: 'New Project' },
      has_specrails: false,
    })

    render(<AddProjectDialog open={true} onClose={onClose} />)
    const pathInput = screen.getByPlaceholderText('/Users/me/my-project')
    await user.type(pathInput, '/some/path')
    const addBtn = screen.getByRole('button', { name: /Add project/i })
    await user.click(addBtn)

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled()
    })
  })

  it('cancel button closes the dialog', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<AddProjectDialog open={true} onClose={onClose} />)
    const cancelBtn = screen.getByRole('button', { name: /Cancel/i })
    await user.click(cancelBtn)
    expect(onClose).toHaveBeenCalled()
  })

  it('shows Add project dialog title', async () => {
    render(<AddProjectDialog open={true} onClose={vi.fn()} />)
    expect(screen.getByRole('heading', { name: /Add project/i })).toBeInTheDocument()
  })


  it('[spec:mission-workspace-plan] offers to talk the project through in a mission', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onTalkInMission = vi.fn()
    render(<AddProjectDialog open={true} onClose={onClose} onTalkInMission={onTalkInMission} />)
    expect(screen.getByTestId('chooser-existing')).toBeInTheDocument()
    expect(screen.queryByTestId('chooser-new')).toBeNull()
    await user.click(screen.getByRole('button', { name: /Talk it through in a mission/ }))
    expect(onTalkInMission).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
  })

})
