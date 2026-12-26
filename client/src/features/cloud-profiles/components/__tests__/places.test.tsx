// Where the chosen profile is seen outside this feature: the title bar, the sidebar, ⌘K and
// the project switcher of a mission.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import { AgentProjectSelector } from '../../../missions/components/AgentProjectSelector'
import { ArcSidebar } from '../../../../components/ArcSidebar'
import { CommandPalette } from '../../../../components/CommandPalette'
import { TitleBar } from '../../../../components/TitleBar'
import { cloudStore } from '../../lib/cloud-store'
import { openingDialog } from '../../lib/opening-dialog'
import { ProfileEmptyScreen } from '../ProfileEmptyScreen'
import type { CloudView } from '../../lib/types'
import { cloudProject, cloudView, fakeCloud, profile } from '../../lib/__tests__/cloud-fixtures'

const desktop = vi.hoisted(() => ({ setActiveProjectId: vi.fn(), reorderProjects: vi.fn(async () => {}) }))
const PROJECTS = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((name) => ({ id: name.toLowerCase(), slug: name, name, path: `/${name}`, db_path: '', added_at: '', last_seen_at: '' }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: PROJECTS, activeProjectId: 'alpha', isLoading: false, removeProject: vi.fn(), addProject: vi.fn(), ...desktop }) }))
const tauriWindow = vi.hoisted(() => ({ isMaximized: vi.fn(async () => false), onResized: vi.fn(async () => () => {}) }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => tauriWindow }))
vi.mock('../../../../context/UiModeContext', async (original) => ({ ...await original<object>(), useUiMode: () => ({ uiMode: 'agent', requestedMode: 'agent', isPending: false, setUiMode: vi.fn(), toggleUiMode: vi.fn() }) }))
const mission = (id: string, title: string, pinned: string | null) => ({ id, title, provider: 'claude', model: null, session_id: null, pinned_project_id: pinned, archivedAt: null, reasoning_effort: null, created_at: '2026-12-22T10:00:00Z', updated_at: '2026-12-22T10:00:00Z' })
const MISSIONS = [mission('m1', 'Home mission', null), mission('m2', 'Alpha mission', 'alpha'), mission('m3', 'Beta mission', 'beta')]
vi.mock('../../../missions/context/AgentChatContext', async (original) => ({
  ...await original<object>(),
  useStreamingConversationIds: () => new Set(),
  useAgentChat: () => ({ archiveScope: 'active', setArchiveScope: vi.fn(), conversationsLoading: false, conversations: MISSIONS, active: null, isStreaming: false, streamingConversationIds: new Set(), unreadConversationIds: new Set(), attentionConversationIds: new Set(), attentionKinds: new Map(), favoriteConversationIds: new Set(), liveByConversation: new Map(), selectConversation: vi.fn(), startNewConversation: vi.fn(), open: vi.fn() }),
}))

// Alpha and Gamma are in Work, with one more that is not on this computer. Beta and Delta are local.
const cloud = (over: Partial<CloudView> = {}) => cloudView({ active: 'work', profiles: [profile('work', 'Work'), profile('empty', 'Empty')], projects: [cloudProject('c-alpha', 'work', 'alpha'), cloudProject('c-gamma', 'work', 'gamma'), cloudProject('c-api', 'work', null, { name: 'Api' })], ...over })
const sidebar = () => render(<ArcSidebar onAddProject={vi.fn()} onOpenPlugins={vi.fn()} />)
const projectNames = () => PROJECTS.map(({ name }) => name).filter((name) => screen.queryByRole('button', { name: new RegExp(`^${name}(?! mission)`) }) !== null)

beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); global.ResizeObserver = vi.fn().mockImplementation(function () { return { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() } }) })
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals() })

describe('switched off', () => {
  it.each([['the server says so', () => new Response(JSON.stringify({ cloud: { enabled: false } }))], ['the server has no such route', () => new Response('{}', { status: 404 })]])('%s: one question and nothing on screen', async (_, answer) => {
    const asked = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { if (String(url).includes('/api/cloud')) { asked(); return answer() } return new Response('{}') }))
    render(<><TitleBar /><TitleBar /><ArcSidebar onAddProject={vi.fn()} onOpenPlugins={vi.fn()} /></>)
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1))
    await act(async () => {})
    expect(screen.queryByTestId('profile-menu')).toBeNull()
    expect(screen.queryByTestId('profile-empty')).toBeNull()
    expect(document.querySelector('[data-testid^="unopened-project"], [data-testid^="project-cloud"]')).toBeNull()
    expect(projectNames()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta'])
    expect(asked).toHaveBeenCalledTimes(1)
  })
})

describe('the title bar', () => {
  it('has the menu in the main window, and not in the others', () => {
    fakeCloud(cloud())
    const { unmount } = render(<TitleBar />)
    expect(screen.getByTestId('profile-menu')).toHaveTextContent('Work')
    unmount()
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
    try {
      render(<TitleBar showSidebarToggles={false} />)
      expect(screen.queryByTestId('profile-menu')).toBeNull()
    } finally { delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ }
  })
})

describe('the sidebar', () => {
  it('lists the projects of the profile, with those that are not here yet and only their missions', async () => {
    fakeCloud(cloud(), (asked) => asked.path.endsWith('/open') ? { body: { projectId: 'api' } } : undefined)
    sidebar()
    expect(projectNames()).toEqual(['Alpha', 'Gamma'])
    expect(screen.getByTestId('unopened-project-c-api')).toHaveTextContent('Api')
    expect(screen.queryByText('Beta mission')).toBeNull()
    fireEvent.click(screen.getByTestId('unopened-project-c-api'))
    fireEvent.click(await screen.findByTestId('open-way-folder'))
    fireEvent.change(screen.getByTestId('open-path'), { target: { value: '/Api' } })
    fireEvent.click(screen.getByTestId('open-project-confirm'))
    await waitFor(() => expect(desktop.setActiveProjectId).toHaveBeenCalledWith('api'))
  })

  it('offers to open them all at once when there are several, and the title bar has the dialog', async () => {
    const two = [cloudProject('c-api', 'work', null, { name: 'Api' }), cloudProject('c-web', 'work', null, { name: 'Web' })]
    fakeCloud(cloud({ projects: two }))
    render(<><TitleBar /><ArcSidebar onAddProject={vi.fn()} onOpenPlugins={vi.fn()} /></>)
    fireEvent.click(screen.getByTestId('open-all-work'))
    expect(await screen.findByTestId('open-profile-dialog')).toHaveTextContent('Open Work on this computer')
    act(() => cloudStore.apply(cloud({ projects: two.slice(1) })))
    expect(screen.queryByTestId('open-all-work')).toBeNull()
  })

  it('shows them all with which profile each is in', () => {
    fakeCloud(cloud({ active: 'all' }))
    sidebar()
    expect(projectNames()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta'])
    expect(screen.getByTestId('project-cloud-alpha')).toHaveTextContent('Work')
    expect(screen.queryByTestId('project-cloud-beta')).toBeNull()
  })

  it('says why a list is empty, and moves a project to it from there', async () => {
    const server = fakeCloud(cloud({ active: 'empty' }))
    sidebar()
    expect(projectNames()).toEqual([])
    fireEvent.click(within(screen.getByTestId('profile-empty')).getByTestId('profile-empty-action'))
    fireEvent.click(await screen.findByTestId('share-project-confirm'))
    await waitFor(() => expect(desktop.setActiveProjectId).toHaveBeenCalledWith('beta'))
    expect(server.calls).toEqual([{ method: 'POST', path: '/projects', body: { projectId: 'beta', profileId: 'empty' } }])
  })

  it('does not call empty a profile this computer cannot open yet', () => {
    fakeCloud(cloud({ active: 'locked', profiles: [profile('locked', null)] }))
    sidebar()
    expect(screen.getByTestId('profile-locked')).toHaveTextContent('This computer cannot open this profile yet.')
    expect(screen.queryByTestId('profile-empty')).toBeNull()
  })

  it('moving one keeps the hidden ones in their place', async () => {
    fakeCloud(cloud())
    sidebar()
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Gamma' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /move up/i }))
    expect(desktop.reorderProjects).toHaveBeenCalledWith(['gamma', 'beta', 'alpha', 'delta'])
  })
})

describe('⌘K and the switcher of a mission', () => {
  it('offer only what the profile shows, also of what the server finds inside the missions', async () => {
    const found = (id: string, title: string, pinned: string) => ({ conversation: mission(id, title, pinned), match: 'content', messageId: null, snippet: null })
    fakeCloud(cloud(), ({ path }) => /agent.*\/search\?/.test(path) ? { body: { results: [found('m4', 'Seen by its words', 'alpha'), found('m5', 'Hidden by its project', 'beta')] } } : undefined)
    render(<CommandPalette />)
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const input = await screen.findByRole('combobox')
    fireEvent.change(input, { target: { value: 'a' } })
    const list = screen.getByRole('listbox')
    await waitFor(() => expect(within(list).getAllByText('Gamma').length).toBeGreaterThan(0))
    expect(within(list).queryByText('Delta')).toBeNull()
    expect(within(list).queryByText('Beta mission')).toBeNull()
    expect(await within(list).findByText('Seen by its words')).toBeInTheDocument()
    expect(within(list).queryByText('Hidden by its project')).toBeNull()
  })

  it('the switcher lists the projects of the profile and still names the one that is chosen', () => {
    fakeCloud(cloud())
    render(<AgentProjectSelector pinnedProjectId="beta" onSelect={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: /Beta/ })
    fireEvent.click(trigger)
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((option) => option.textContent)).toEqual([expect.stringContaining('Home'), 'Alpha', 'Gamma'])
  })
})

describe('the middle of the window, with no project open', () => {
  const screenOf = (over: Partial<CloudView>) => { fakeCloud(cloud(over)); render(<ProfileEmptyScreen otherwise={<p>Welcome</p>} />) }

  it('says that the profile is empty, not that this computer has no projects', () => {
    screenOf({ active: 'empty' })
    expect(screen.getByTestId('profile-empty-screen')).toHaveTextContent('This profile has no projects yet')
    expect(screen.queryByText('Welcome')).toBeNull()
  })

  it('offers to open here what the profile has in other computers', async () => {
    screenOf({ projects: [cloudProject('c-api', 'work', null, { name: 'Api' })] })
    fireEvent.click(within(screen.getByTestId('profile-empty-screen')).getByRole('button', { name: /Open here/ }))
    expect(await screen.findByTestId('open-project-confirm')).toBeInTheDocument()
  })

  it('offers to open them all at once when there are several, and is the way back while it runs', () => {
    const projects = [cloudProject('c-api', 'work', null, { name: 'Api' }), cloudProject('c-web', 'work', null, { name: 'Web' })]
    screenOf({ projects })
    fireEvent.click(screen.getByTestId('empty-open-all-work'))
    expect(openingDialog.get()).toBe('work')
    openingDialog.close()
    act(() => cloudStore.apply(cloud({ projects, opening: { profileId: 'work', folder: '/code', running: true, items: [{ id: 'c-api', name: 'Api', state: 'opening' }, { id: 'c-web', name: 'Web', state: 'waiting' }] } })))
    expect(screen.getByTestId('empty-open-all-work')).toHaveTextContent('Opening Work: 0 of 2')
    act(() => cloudStore.apply(cloud({ projects: projects.slice(1) })))
    expect(screen.queryByTestId('empty-open-all-work')).toBeNull()
  })

  it.each([['projects are shown', { active: 'work' }], ['the feature is off', { enabled: false, active: 'local' }]])('stays out of the way while %s', (_, over) => {
    screenOf(over)
    expect(screen.getByText('Welcome')).toBeInTheDocument()
  })
})
