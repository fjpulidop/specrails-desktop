import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../../test-utils'

const addProject = vi.fn()
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ addProject }) }))
const notifyError = vi.fn()
vi.mock('../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), promise: vi.fn() } }))

import { AddProjectDialog } from '../AddProjectDialog'
import { NewProjectForm, projectDestination, projectFolderName } from '../NewProjectForm'

let requests: Array<{ url: string; body: unknown }>
let createAnswer: { status: number; body: unknown }
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  requests = []; createAnswer = { status: 201, body: { path: '/Users/ana/projects/my-app' } }
  addProject.mockReset(); notifyError.mockReset()
  addProject.mockResolvedValue({ project: { id: 'proj-9', name: 'My app' }, has_specrails: false })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/api/repositories/create')) { requests.push({ url, body: JSON.parse(String(init?.body)) }); return json(createAnswer.status, createAnswer.body) }
    return json(200, {})
  }))
})
const fill = (name: string, location: string, idea = ''): void => {
  fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: name } })
  fireEvent.change(screen.getByLabelText(/^Where to create it/), { target: { value: location } })
  if (idea) fireEvent.change(screen.getByLabelText('What do you want to build?'), { target: { value: idea } })
}

describe('a new project', () => {
  it('names its folder after the project, inside the place the person chose', () => {
    expect(projectFolderName('Mi App de Exportación')).toBe('mi-app-de-exportacion')
    expect(projectFolderName('¡¿?!')).toBe('project')
    expect(projectDestination('/Users/ana/projects/', 'My app')).toBe('/Users/ana/projects/my-app')
    expect(projectDestination('C:\\Users\\ana\\projects', 'My app')).toBe('C:\\Users\\ana\\projects\\my-app')
  })

  it('creates an empty repository, adds it as a project and hands over to the mission, with the idea', async () => {
    const onCreated = vi.fn()
    render(<NewProjectForm onBack={vi.fn()} onCreated={onCreated} />)
    // Nothing can be created until it has a name and an absolute place.
    expect(screen.getByTestId('new-project-create')).toBeDisabled()
    fill('My app', 'projects')
    expect(screen.getByTestId('new-project-create')).toBeDisabled()
    fill('My app', '/Users/ana/projects', '  A CLI that exports customers to CSV. ')
    expect(screen.getByTestId('new-project-destination')).toHaveTextContent('It will be created at /Users/ana/projects/my-app')
    fireEvent.click(screen.getByTestId('new-project-create'))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('proj-9', 'A CLI that exports customers to CSV.'))
    expect(requests).toEqual([{ url: '/api/repositories/create', body: { destination: '/Users/ana/projects/my-app', name: 'My app' } }])
    expect(addProject).toHaveBeenCalledWith('/Users/ana/projects/my-app', 'My app')
    expect(toast.success).toHaveBeenCalledWith('My app was created', { id: 'project-added-proj-9' })
  })

  it('says why when the repository cannot be created, and creates no project', async () => {
    createAnswer = { status: 409, body: { error: 'The destination already exists. Choose a new folder.', code: 'destination_exists' } }
    const onCreated = vi.fn()
    render(<NewProjectForm onBack={vi.fn()} onCreated={onCreated} />)
    fill('My app', '/Users/ana/projects')
    fireEvent.click(screen.getByTestId('new-project-create'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('The project could not be created', expect.objectContaining({ detail: expect.stringContaining('already exists') })))
    expect(addProject).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()
    // The person can put it right and try again.
    expect(screen.getByTestId('new-project-create')).toBeEnabled()
  })

  it('is what "New project" opens in Add project, and goes back to the choice', async () => {
    const onProjectCreated = vi.fn(), onClose = vi.fn()
    render(<AddProjectDialog open onClose={onClose} onProjectCreated={onProjectCreated} />)
    expect(screen.getByTestId('chooser-new')).toHaveTextContent('Start an empty repository and tell the agent what you want to build.')
    fireEvent.click(screen.getByTestId('chooser-new'))
    expect(await screen.findByTestId('new-project-dialog')).toHaveTextContent('Specrails creates an empty Git repository')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByTestId('chooser-existing')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('chooser-new'))
    fill('My app', '/Users/ana/projects')
    fireEvent.click(screen.getByTestId('new-project-create'))
    await waitFor(() => expect(onProjectCreated).toHaveBeenCalledWith('proj-9', ''))
    expect(onClose).toHaveBeenCalled()
  })
})
