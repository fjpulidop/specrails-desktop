// On a computer with no project of its own there is nothing to put the copy beside.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { toast } from 'sonner'
import { cloudStore } from '../../lib/cloud-store'
import { cloudProject, cloudView, fakeCloud } from '../../lib/__tests__/cloud-fixtures'
import { OpenProjectDialog } from '../OpenProjectDialog'

const picker = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => picker)
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn(), isLoading: false }) }))
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); vi.clearAllMocks() })

const api = cloudProject('c-api', 'work', null, { name: 'Api' })
const opened = (settings: Record<string, unknown>, project = api) => {
  fakeCloud(cloudView({ projects: [project] }), (asked) => asked.path.endsWith('/api/settings') ? { body: settings } : undefined)
  render(<OpenProjectDialog project={project} onClose={vi.fn()} />)
}

describe('the first project of a computer', () => {
  it.each([
    ['the folder the person chose for copies', { agentCloneRoot: '/code/', agentCloneRootDefault: '/home/me/specrails' }, '/code/c-api'],
    ['the folder the app uses', { agentCloneRootDefault: 'C:\\Users\\me\\specrails' }, 'C:\\Users\\me\\specrails\\c-api'],
  ])('is offered %s', async (_, settings, destination) => {
    opened(settings)
    await waitFor(() => expect(screen.getByTestId('open-path')).toHaveValue(destination))
    expect(screen.getByTestId('open-project-confirm')).toBeEnabled()
    // Emptied by the person, it stays empty.
    fireEvent.change(screen.getByTestId('open-path'), { target: { value: '' } })
    await act(async () => {})
    expect(screen.getByTestId('open-path')).toHaveValue('')
  })

  it('keeps what the person writes before the answer, and asks for nothing when there is no repository to copy', async () => {
    opened({ agentCloneRootDefault: '/home/me/specrails' })
    fireEvent.change(screen.getByTestId('open-path'), { target: { value: '/mine' } })
    await act(async () => {})
    expect(screen.getByTestId('open-path')).toHaveValue('/mine')
    cleanup()
    opened({ agentCloneRootDefault: '/home/me/specrails' }, { ...api, remote: null })
    await act(async () => {})
    expect(screen.getByTestId('open-path')).toHaveValue('')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('is not offered to be cloned from a server the app does not clone from: it says which repository the folder is a copy of', async () => {
    opened({ agentCloneRootDefault: '/home/me/specrails' }, { ...api, remote: 'gitlab.com/acme/api' })
    await act(async () => {})
    expect(screen.queryByTestId('open-way-clone')).toBeNull()
    expect(screen.getByTestId('open-path')).toHaveValue('')
    expect(screen.getByTestId('open-project-confirm')).toHaveTextContent('Open')
    expect(screen.getByText('It has to be a copy of gitlab.com/acme/api.')).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('choosing the folder in the app', () => {
  const choose = async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {})
    opened({ agentCloneRootDefault: '/home/me/specrails' })
    await waitFor(() => expect(screen.getByTestId('open-path')).toHaveValue('/home/me/specrails/c-api'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    await waitFor(() => expect(picker.open).toHaveBeenCalled())
    await act(async () => {})
  }

  it('puts the copy in it, and nothing changes or is said when the person closes the picker', async () => {
    picker.open.mockResolvedValue(null)
    await choose()
    expect(screen.getByTestId('open-path')).toHaveValue('/home/me/specrails/c-api')
    picker.open.mockResolvedValue('/code')
    fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    await waitFor(() => expect(screen.getByTestId('open-path')).toHaveValue('/code/c-api'))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says so when the picker does not open', async () => {
    picker.open.mockRejectedValue('dialog.open not allowed')
    await choose()
    expect(toast.error).toHaveBeenCalledWith('The folder picker did not open. Type the path instead.', expect.objectContaining({ description: 'dialog.open not allowed' }))
    expect(screen.getByTestId('open-path')).toHaveValue('/home/me/specrails/c-api')
  })
})
