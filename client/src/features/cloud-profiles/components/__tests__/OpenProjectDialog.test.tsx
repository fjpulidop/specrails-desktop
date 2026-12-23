// On a computer with no project of its own there is nothing to put the copy beside.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { cloudStore } from '../../lib/cloud-store'
import { cloudProject, cloudView, fakeCloud } from '../../lib/__tests__/cloud-fixtures'
import { OpenProjectDialog } from '../OpenProjectDialog'

vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn(), isLoading: false }) }))
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals() })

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
})
