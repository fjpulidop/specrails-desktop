// A whole profile opened on this computer: what is asked, how it goes, the way back to it and what is missing at the end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import { toast } from 'sonner'
import { OPEN_APP_SETTINGS_EVENT, OPEN_PROJECT_SETTINGS_EVENT } from '../../../../lib/app-settings-events'
import { cloudStore } from '../../lib/cloud-store'
import { openingDialog } from '../../lib/opening-dialog'
import type { CloudView, MissingView, OpeningItem, OpeningPlan, OpeningView } from '../../lib/types'
import { cloudProject, cloudView, fakeCloud, profile } from '../../lib/__tests__/cloud-fixtures'
import { MissingDialog } from '../MissingHere'
import { OpenAllRows, ProfileOpeningHost } from '../ProfileOpening'

const picker = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => picker)
const shell = vi.hoisted(() => ({ openExternalUrl: vi.fn(async () => true) }))
vi.mock('../../../../lib/tauri-shell', async (original) => ({ ...await original<object>(), ...shell }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
const desktop = vi.hoisted(() => ({ projects: [] as Array<{ id: string; name: string; path: string }>, activeProjectId: null as string | null, isLoading: false, setActiveProjectId: vi.fn() }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ ...desktop }) }))

const PROJECTS = [cloudProject('shop', 'work', null, { name: 'Shop' }), cloudProject('notes', 'work', null, { name: 'Notes' }), cloudProject('docs', 'work', null, { name: 'Docs', remote: 'gitlab.com/acme/docs' }), cloudProject('ideas', 'work', null, { name: 'Ideas', remote: null })]
const PLAN: OpeningPlan = { folder: '/code', items: [{ id: 'shop', name: 'Shop', how: 'clone' }, { id: 'notes', name: 'Notes', how: 'link' }, { id: 'docs', name: 'Docs', how: 'manual' }, { id: 'ideas', name: 'Ideas', how: 'manual' }] }
const NOTHING: MissingView = { tools: [], providers: [], projects: [] }
const item = (id: string, state: OpeningItem['state'], over: Partial<OpeningItem> = {}): OpeningItem => ({ id, name: PROJECTS.find((project) => project.id === id)!.name, state, ...(state === 'opened' ? { projectId: `here-${id}` } : {}), ...over })
const list = (items: OpeningItem[], running = true, profileId = 'work'): OpeningView => ({ profileId, folder: '/code', running, items })

/** The answers of the server; each may be changed by the test. */
const said = { plan: () => ({ body: { plan: PLAN } }) as { status?: number; body: Record<string, unknown> }, missing: NOTHING }
const start = (over: Partial<CloudView> = {}) => {
  const server = fakeCloud(cloudView({ active: 'work', profiles: [profile('work', 'Work'), profile('home', 'Home')], projects: PROJECTS, ...over }), ({ path }) => path.endsWith('/api/settings') ? { body: { agentCloneRootDefault: '/code' } }
    : path.endsWith('/open/plan') ? said.plan() : path.includes('/missing') ? { body: { missing: said.missing } } : undefined)
  const view = render(<><OpenAllRows /><ProfileOpeningHost /></>)
  return {
    server,
    says: (next: Partial<CloudView>) => act(() => { server.view = { ...server.view, ...next }; cloudStore.apply(server.view) }),
    draw: () => view.rerender(<><OpenAllRows /><ProfileOpeningHost /></>),
  }
}
const open = async (): Promise<HTMLElement> => { fireEvent.click(screen.getByTestId('open-all-work')); return screen.findByTestId('open-profile-dialog') }
const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url))

beforeEach(() => { Object.assign(desktop, { projects: [], activeProjectId: null, isLoading: false }); said.plan = () => ({ body: { plan: PLAN } }); said.missing = NOTHING })
afterEach(() => { cleanup(); openingDialog.close(); cloudStore.reset(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('the way to open a whole profile', () => {
  it('is there with two projects or more that are not here, and says which profile when they are all shown', () => {
    const { says } = start()
    expect(screen.getByTestId('open-all-work')).toHaveTextContent('Open all here…')
    says({ active: 'all' })
    expect(screen.getByTestId('open-all-work')).toHaveTextContent('Open all of Work here…')
    expect(screen.queryByTestId('open-all-home')).toBeNull()
    says({ projects: PROJECTS.slice(0, 1) })
    expect(screen.queryByTestId('open-all-work')).toBeNull()
    says({ projects: PROJECTS, active: 'local' })
    expect(screen.queryByTestId('open-all-work')).toBeNull()
  })

  it('is the way back to it while it runs or has something to say, whatever is shown', () => {
    const { says } = start({ active: 'local', opening: list([item('shop', 'opened'), item('notes', 'opening')]) })
    expect(screen.getByTestId('open-all-work')).toHaveTextContent('Opening Work: 1 of 2')
    says({ opening: list([item('shop', 'opened'), item('notes', 'failed', { why: 'clone_failed' })], false) })
    expect(screen.getByTestId('open-all-work')).toHaveTextContent('Work: 1 project not opened')
    says({ opening: list([item('shop', 'opened'), item('notes', 'opened')], false) })
    expect(screen.getByTestId('open-all-work')).toHaveTextContent('Work is open here')
    says({ opening: null })
    expect(screen.queryByTestId('open-all-work')).toBeNull()
  })
})

describe('asking where', () => {
  it('says what will be done with the folder of copies, and what is for the person and why', async () => {
    const { server } = start()
    const dialog = await open()
    await waitFor(() => expect(screen.getByTestId('open-profile-folder')).toHaveValue('/code'))
    expect(await within(dialog).findByText('1 project will be cloned with the Git credentials of this computer.')).toBeInTheDocument()
    expect(screen.getByTestId('open-profile-link')).toHaveTextContent('1 project is already on this computer and will be linked.Notes')
    expect(screen.getByTestId('opening-docs')).toHaveTextContent('It is at gitlab.com/acme/docs, and Specrails only clones from GitHub.')
    expect(screen.getByTestId('opening-ideas')).toHaveTextContent('It has no address to clone it from.')
    expect(server.calls).toEqual([{ method: 'POST', path: '/profiles/work/open/plan', body: { folder: '/code' } }])
    const confirm = screen.getByTestId('open-profile-confirm')
    expect(confirm).toHaveTextContent('Open 2 projects')
    fireEvent.click(confirm)
    await waitFor(() => expect(server.calls.at(-1)).toEqual({ method: 'POST', path: '/profiles/work/open', body: { folder: '/code' } }))
    // One of the others is opened as always, from here.
    fireEvent.click(screen.getByTestId('opening-choose-docs'))
    expect(await screen.findByTestId('open-project-dialog')).toHaveTextContent('Docs')
  })

  it('leaves to the person one that may be a project of this computer, and says which', async () => {
    const doubt = 'On this computer, Ops, Tools are from the same repository. If one of them is the same project, open it with that one; if not, give it a copy of its own.'
    said.plan = () => ({ body: { plan: { folder: '/code', items: [{ id: 'shop', name: 'Shop', how: 'clone' }, { id: 'notes', name: 'Notes', how: 'manual', candidates: ['Ops', 'Tools'] }, { id: 'docs', name: 'Docs', how: 'manual' }] } } })
    const { says } = start(), dialog = await open()
    expect(await within(dialog).findByText('These may already be on this computer:')).toBeInTheDocument()
    expect(screen.getByTestId('opening-notes')).toHaveTextContent(doubt)
    // The other one is for them because of where it is.
    expect(within(screen.getByText('These are for you: clone each one and choose its folder.').parentElement!).queryByTestId('opening-notes')).toBeNull()
    expect(screen.getByTestId('open-profile-confirm')).toHaveTextContent('Open 1 project')
    says({ opening: list([item('shop', 'opened'), item('notes', 'manual', { candidates: ['Ops', 'Tools'] })], false) })
    expect(await screen.findByTestId('opening-notes')).toHaveTextContent(doubt)
    fireEvent.click(screen.getByTestId('opening-choose-notes'))
    expect(await screen.findByTestId('open-project-dialog')).toHaveTextContent('Notes')
  })

  it('says why a folder does not serve, beside it, and opens nothing until another one does', async () => {
    said.plan = () => ({ status: 400, body: { error: 'folder', detail: '/nowhere does not exist' } })
    const { server } = start()
    await open()
    expect(await screen.findByText(/\/nowhere does not exist/)).toBeInTheDocument()
    expect(screen.getByTestId('open-profile-folder')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('open-profile-confirm')).toBeDisabled()
    expect(toast.error).not.toHaveBeenCalled()
    said.plan = () => ({ body: { plan: { ...PLAN, folder: '/other' } } })
    fireEvent.change(screen.getByTestId('open-profile-folder'), { target: { value: '/other' } })
    // Not with the answer of the folder of before.
    expect(screen.getByTestId('open-profile-confirm')).toBeDisabled()
    await waitFor(() => expect(screen.getByTestId('open-profile-confirm')).toBeEnabled())
    expect(server.calls.at(-1)?.body).toEqual({ folder: '/other' })
  })

  it('takes the folder of the picker of the system', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {})
    picker.open.mockResolvedValue('D:\\code')
    start()
    await open()
    await waitFor(() => expect(screen.getByTestId('open-profile-folder')).toHaveValue('/code'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    await waitFor(() => expect(screen.getByTestId('open-profile-folder')).toHaveValue('D:\\code'))
  })

  it('waits for the profile that is being opened', async () => {
    const { says } = start({ opening: list([item('shop', 'opening')], true, 'home') })
    await open()
    expect(await screen.findByText('Home is being opened now. This one can be opened when it ends.')).toBeInTheDocument()
    await screen.findByTestId('open-profile-clone')
    expect(screen.getByTestId('open-profile-confirm')).toBeDisabled()
    says({ opening: null })
    expect(screen.getByTestId('open-profile-confirm')).toBeEnabled()
  })
})

describe('how it goes', () => {
  it('has a line per project, goes on without the dialog, and stops after the one it is with', async () => {
    const { server, says } = start({ opening: list([item('shop', 'opened'), item('notes', 'opening'), item('docs', 'waiting')]) })
    const dialog = await open()
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 of 3 open. It goes on even if you close this window.')
    expect(screen.getByTestId('opening-shop')).toHaveTextContent('ShopOpen')
    expect(screen.getByTestId('opening-notes')).toHaveTextContent('NotesOpening')
    expect(screen.getByTestId('opening-docs')).toHaveTextContent('DocsWaiting')
    fireEvent.click(screen.getByTestId('open-profile-leave'))
    await waitFor(() => expect(screen.queryByTestId('open-profile-dialog')).toBeNull())
    expect(server.calls).toEqual([])
    says({ opening: list([item('shop', 'opened'), item('notes', 'opened'), item('docs', 'opening')]) })
    await open()
    fireEvent.click(screen.getByTestId('open-profile-stop'))
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/profiles/work/open/close', body: {} }]))
    await waitFor(() => expect(screen.queryByTestId('open-profile-dialog')).toBeNull())
  })

  it('says why each one was not opened, and tries again with the same folder', async () => {
    const { server } = start({ opening: list([item('shop', 'failed', { why: 'offline', detail: '' }), item('notes', 'waiting'), item('docs', 'manual'), item('ideas', 'failed', { why: 'server', detail: 'internal' })], false) })
    await open()
    expect(screen.getByTestId('opening-shop')).toHaveTextContent('Could not be opened')
    expect(screen.getByTestId('opening-notes')).toHaveTextContent('Not opened yet')
    expect(screen.getByTestId('opening-docs')).toHaveTextContent('By handIt is at gitlab.com/acme/docs')
    expect(screen.getByTestId('opening-ideas')).not.toHaveTextContent('internal')
    // With none open there is nothing to look at.
    expect(screen.queryByTestId('missing-here')).toBeNull()
    fireEvent.click(screen.getByTestId('open-profile-again'))
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/profiles/work/open', body: { folder: '/code' } }]))
  })

  it('has nothing to try again when the rest is by hand, and is over when the person says so', async () => {
    const { server } = start({ opening: list([item('shop', 'opened'), item('docs', 'manual')], false) })
    await open()
    expect(screen.queryByTestId('open-profile-again')).toBeNull()
    fireEvent.click(screen.getByTestId('opening-choose-docs'))
    fireEvent.click(await screen.findByTestId('open-project-leave'))
    fireEvent.keyDown(screen.getByTestId('open-profile-dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('open-profile-dialog')).toBeNull())
    // Closed with something left, the way back stays.
    expect(server.calls).toEqual([])
    await open()
    fireEvent.click(screen.getByTestId('open-profile-done'))
    await waitFor(() => expect(server.calls.map(({ path }) => path)).toEqual(['/profiles/work/open/close']))
  })

  it('looks again at what is missing when one more is open', async () => {
    const here = { projects: PROJECTS.map((project) => project.id === 'shop' ? { ...project, projectId: 'here-shop' } : project) }
    const { says } = start({ ...here, opening: list([item('shop', 'opened'), item('docs', 'manual')], false) })
    await open()
    expect(await screen.findByTestId('missing-nothing')).toBeInTheDocument()
    const looks = () => asked().filter((url) => url.includes('/missing')).length, before = looks()
    said.missing = { ...NOTHING, projects: [{ projectId: 'here-docs', name: 'Docs', variables: ['DOCS_TOKEN'], ofChecks: [], repositories: [] }] }
    says({ projects: here.projects.map((project) => project.id === 'docs' ? { ...project, projectId: 'here-docs' } : project), opening: list([item('shop', 'opened'), item('docs', 'opened')], false) })
    // Not while it looks either: that was said of the ones before.
    expect(screen.queryByTestId('missing-nothing')).toBeNull()
    expect(await screen.findByTestId('missing-here-docs-variables')).toHaveTextContent('DOCS_TOKEN')
    expect(looks()).toBe(before + 1)
    // What the cloud says of anything else is no reason to look again.
    says({ profiles: [profile('work', 'Work'), profile('home', 'House')] })
    expect(looks()).toBe(before + 1)
  })

  it('says what is missing by the last answer, though one of before arrives later', async () => {
    const opened = (...ids: string[]) => PROJECTS.map((project) => ids.includes(project.id) ? { ...project, projectId: `here-${project.id}` } : project)
    const { says } = start({ projects: opened('shop'), opening: list([item('shop', 'opened'), item('docs', 'manual')], false) })
    const answers = vi.mocked(fetch).getMockImplementation()!, late: Array<() => void> = []
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const answer = await answers(url, init)
      if (String(url).includes('/missing') && !late.length) await new Promise<void>((resolve) => { late.push(resolve) })
      return answer
    })
    await open()
    await waitFor(() => expect(late).toHaveLength(1))
    said.missing = { ...NOTHING, projects: [{ projectId: 'here-docs', name: 'Docs', variables: ['DOCS_TOKEN'], ofChecks: [], repositories: [] }] }
    says({ projects: opened('shop', 'docs'), opening: list([item('shop', 'opened'), item('docs', 'opened')], false) })
    expect(await screen.findByTestId('missing-here-docs-variables')).toBeInTheDocument()
    await act(async () => { late[0]!() })
    expect(screen.getByTestId('missing-here-docs-variables')).toBeInTheDocument()
    expect(screen.queryByTestId('missing-nothing')).toBeNull()
  })

  it('is over by itself when everything was opened and seen, unless the person goes to solve something', async () => {
    said.missing = { ...NOTHING, providers: [{ id: 'codex', name: 'Codex', why: 'signed_out' }] }
    const { server } = start({ opening: list([item('shop', 'opened'), item('notes', 'opened')], false) })
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Go to AI providers' }))
    await waitFor(() => expect(screen.queryByTestId('open-profile-dialog')).toBeNull())
    expect(server.calls).toEqual([])
    const dialog = await open()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(server.calls.map(({ path }) => path)).toEqual(['/profiles/work/open/close']))
  })
})

describe('the first project that arrives', () => {
  const here = (...ids: string[]) => { desktop.projects = ids.map((id) => ({ id: `here-${id}`, name: id, path: `/code/${id}` })) }
  const linked = (...ids: string[]) => PROJECTS.map((project) => ids.includes(project.id) ? { ...project, projectId: `here-${project.id}` } : project)

  it('is where the person goes when there was none, and only that one', () => {
    const { says, draw } = start()
    says({ opening: list([item('shop', 'opening'), item('notes', 'waiting')]) })
    here('shop'); draw()
    // Not yet: its Specs are on their way.
    expect(desktop.setActiveProjectId).not.toHaveBeenCalled()
    says({ projects: linked('shop'), opening: list([item('shop', 'opened'), item('notes', 'opening')]) })
    expect(desktop.setActiveProjectId.mock.calls).toEqual([['here-shop']])
    desktop.activeProjectId = 'here-shop'; draw()
    here('shop', 'notes'); draw()
    says({ projects: linked('shop', 'notes'), opening: list([item('shop', 'opened'), item('notes', 'opened')], false) })
    // The person goes Home: they are left there.
    desktop.activeProjectId = null; draw()
    expect(desktop.setActiveProjectId).toHaveBeenCalledTimes(1)
  })

  it('is also the one that was on its way when the list was closed', () => {
    const { says, draw } = start()
    says({ opening: list([item('shop', 'opening'), item('notes', 'waiting')]) })
    says({ opening: null })
    expect(desktop.setActiveProjectId).not.toHaveBeenCalled()
    here('shop'); says({ projects: linked('shop') }); draw()
    expect(desktop.setActiveProjectId.mock.calls).toEqual([['here-shop']])
  })

  it.each([['one is open', { activeProjectId: 'here-docs' }], ['they are at Home, with projects to choose from', {}], ['the app is still reading the projects', { isLoading: true }]])('does not take the person anywhere when %s', (_, now) => {
    here('docs')
    Object.assign(desktop, now)
    if (desktop.isLoading) desktop.projects = []
    const { says, draw } = start({ projects: linked('docs') })
    says({ projects: linked('docs'), opening: list([item('shop', 'opening'), item('notes', 'waiting')]) })
    desktop.isLoading = false; here('docs', 'shop'); draw()
    says({ projects: linked('docs', 'shop'), opening: list([item('shop', 'opened'), item('notes', 'opening')]) })
    expect(desktop.setActiveProjectId).not.toHaveBeenCalled()
  })
})

describe('what is missing on this computer', () => {
  const look = (missing: MissingView) => {
    said.missing = missing
    start()
    const onClose = vi.fn()
    render(<MissingDialog profile={profile('work', 'Work')} onClose={onClose} />)
    return onClose
  }
  const went = (event: string) => { const seen: unknown[] = [], listen = (raised: Event) => { seen.push((raised as CustomEvent).detail) }; window.addEventListener(event, listen); return seen }

  it('says it in one line when it is nothing', async () => {
    look(NOTHING)
    expect(await screen.findByTestId('missing-nothing')).toHaveTextContent('Nothing is missing on this computer.')
  })

  it('takes the person to where each thing is solved', async () => {
    const onClose = look({
      tools: [{ id: 'git', name: 'Git', why: 'too_old', url: 'https://git-scm.com' }, { id: 'gh', name: 'GitHub CLI', why: 'signed_out' }], providers: [{ id: 'codex', name: 'Codex', why: 'not_installed' }],
      projects: [{ projectId: 'p1', name: 'Shop', variables: ['API_URL', 'STRIPE_KEY'], ofChecks: ['STRIPE_KEY'], repositories: ['web', 'worker'] }],
    })
    const project = went(OPEN_PROJECT_SETTINGS_EVENT), app = went(OPEN_APP_SETTINGS_EVENT)
    const git = await screen.findByTestId('missing-git')
    expect(git).toHaveTextContent('Version too old')
    fireEvent.click(within(git).getByRole('button', { name: 'Get it' }))
    expect(shell.openExternalUrl).toHaveBeenCalledWith('https://git-scm.com')
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('missing-gh')).toHaveTextContent('Signed out. Run gh auth login in a terminal')
    expect(within(screen.getByTestId('missing-gh')).queryByRole('button')).toBeNull()
    expect(screen.getByTestId('missing-codex')).toHaveTextContent('CodexNot installed')
    fireEvent.click(screen.getByRole('button', { name: 'Go to AI providers' }))
    expect(app).toEqual([{ section: 'specrailsAgents', settingId: 'providers' }])
    expect(screen.getByTestId('missing-p1-variables')).toHaveTextContent('API_URLEnvironment variable without a value')
    fireEvent.click(screen.getByRole('button', { name: 'Go to Environment' }))
    expect(screen.getByTestId('missing-p1-checks')).toHaveTextContent('STRIPE_KEYVariable of its verification commands without a value')
    fireEvent.click(screen.getByRole('button', { name: 'Go to Verification commands' }))
    expect(screen.getByTestId('missing-p1-repositories')).toHaveTextContent('web, workerRepositories that are not here')
    fireEvent.click(screen.getByRole('button', { name: 'Go to Repositories' }))
    expect(project).toEqual([{ section: 'environment', settingId: 'worktreeEnv', projectId: 'p1' }, { section: 'agentRuntime', settingId: 'verificationCommands', projectId: 'p1' }, { section: 'general', settingId: 'repositories', projectId: 'p1' }])
    expect(onClose).toHaveBeenCalledTimes(4)
  })

  it('does not say that nothing is missing when it could not look at everything, and looks again without what it remembers', async () => {
    look({ ...NOTHING, unchecked: true })
    expect(await screen.findByTestId('missing-unchecked')).toBeInTheDocument()
    expect(screen.queryByTestId('missing-nothing')).toBeNull()
    said.missing = NOTHING
    fireEvent.click(screen.getByTestId('missing-again'))
    expect(await screen.findByTestId('missing-nothing')).toBeInTheDocument()
    expect(screen.queryByTestId('missing-unchecked')).toBeNull()
    expect(asked().filter((url) => url.includes('/missing')).map((url) => url.replace(/^.*\/api\/cloud/, ''))).toEqual(['/profiles/work/missing', '/profiles/work/missing?again=1'])
  })

  it('says so when it cannot be asked, and keeps the way to ask again', async () => {
    look(NOTHING)
    await screen.findByTestId('missing-nothing')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('no connection') }))
    fireEvent.click(screen.getByTestId('missing-again'))
    await waitFor(() => expect(within(screen.getByTestId('missing-here')).getByRole('status').querySelector('.text-destructive')).not.toBeNull())
    expect(screen.getByTestId('missing-again')).toBeEnabled()
  })
})
