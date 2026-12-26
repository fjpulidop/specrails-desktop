import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import { cloudStore } from '../../lib/cloud-store'
import type { CloudView, ConflictView } from '../../lib/types'
import { cloudProject, cloudView, fakeCloud, profile } from '../../lib/__tests__/cloud-fixtures'

vi.mock('../../../../lib/tauri-shell', () => ({ openExternalUrl: vi.fn(async () => true), isTauri: () => false }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [{ id: 'shop', name: 'Shop', path: '/code/shop' }, { id: 'blog', name: 'Blog', path: '/work/blog' }], activeProjectId: 'blog', setActiveProjectId: vi.fn(), isLoading: false }) }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', () => ({ notifyError }))
const info = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { info } }))
import { ProfilesSection } from '../ProfilesSection'

const section = (view: CloudView, answer?: Parameters<typeof fakeCloud>[1]) => { const server = fakeCloud(view, answer); render(<ProfilesSection />); return server }
const click = (id: string) => fireEvent.click(screen.getByTestId(id))
const more = async (trigger: string, item: string) => { click(trigger); fireEvent.click(await screen.findByTestId(item)) }
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.clear() })

const conflict = (over: Partial<ConflictView> = {}): ConflictView => ({ id: 'x1', projectId: 'shop', about: { kind: 'spec', key: '12', title: 'Export' }, path: ['record', 'criteria', 'C3', 'text'], kept: 'It takes 2 s.', other: 'It takes 5 s.', inForce: 'cloud', canChoose: true, at: '2026-12-22T10:00:00Z', ...over })

describe('Settings ▸ Profiles', () => {
  it('shows nothing while it is switched off', () => {
    const { container } = render(<ProfilesSection />)
    expect(container).toBeEmptyDOMElement()
  })

  it('signed out says what it is for, and why the last attempt failed', () => {
    section(cloudView({ session: 'out', account: null, signInError: 'not_invited' }))
    expect(screen.getByTestId('cloud-account')).toHaveTextContent('Sign in to work on the same projects from several computers')
    expect(screen.getByTestId('cloud-sign-in-error')).toHaveTextContent('This GitHub account is not invited yet.')
    expect(screen.queryByTestId('cloud-computers')).toBeNull()
    expect(screen.getByTestId('cloud-sign-in-error')).not.toHaveTextContent('still here')
  })

  it('put out of the account, says that everything is still here, and what waits to be chosen can be', async () => {
    const server = section(cloudView({ session: 'out', account: null, signInError: 'blocked', putOut: true, computers: [], profiles: [], projects: [], conflicts: [conflict()] }))
    expect(screen.getByTestId('cloud-sign-in-error')).toHaveTextContent('This GitHub account cannot use Specrails Cloud. Everything this computer had is still here, as local projects.')
    click('conflict-keep-other-x1')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/conflicts/x1', body: { keep: 'other' } }]))
    // Its own words say it already.
    act(() => cloudStore.apply({ ...server.view, signInError: 'signed_out' }))
    expect(screen.getByTestId('cloud-sign-in-error').textContent!.match(/still here/g)).toHaveLength(1)
  })

  it('waiting: the letters of each computer that can let it in, or the recovery code', async () => {
    const server = section(cloudView({ session: 'waiting', computers: [], profiles: [profile('work', null)], approvers: [{ id: 'office', name: 'Office', letters: 'KQXM', confirmed: false }], recovery: { exists: true } }), (asked) => asked.path === '/recovery/use' ? { status: 400, body: { error: 'wrong_recovery_code', detail: 'no' } } : undefined)
    const row = screen.getByTestId('approver-office')
    expect(within(row).getByText('Letters: K Q X M')).toBeInTheDocument()
    expect(row).toHaveTextContent('Compare these letters with the ones you see on Office.')
    expect(screen.getByTestId('cloud-entry')).toHaveTextContent('You do not have to wait here')
    expect(screen.queryByTestId('entry-no-code')).toBeNull()
    click('approver-same-office')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/approvers/office/confirm', body: { letters: 'KQXM' } }]))
    act(() => cloudStore.apply({ ...server.view, approvers: [{ id: 'office', name: 'Office', letters: 'KQXM', confirmed: true }] }))
    expect(screen.getByTestId('approver-office')).toHaveTextContent('Now accept it on the other computer.')
    fireEvent.change(screen.getByTestId('recovery-use-code'), { target: { value: 'ABCD-EFGH' } })
    click('recovery-use')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That is not the recovery code. Check that it is complete.', expect.anything()))
    expect(server.calls[1]).toMatchObject({ path: '/recovery/use', body: { code: 'ABCD-EFGH' } })
  })

  it('waiting with no recovery code, says what is lost with the other computers', () => {
    section(cloudView({ session: 'waiting', computers: [], profiles: [], approvers: [{ id: 'office', name: 'Office', letters: 'KQXM', confirmed: false }] }))
    expect(screen.getByTestId('entry-no-code')).toHaveTextContent('this account has no recovery code')
    expect(screen.queryByTestId('recovery-use')).toBeNull()
  })

  it('with no room for one more computer says what to do, and with none known yet shows no empty list of them', () => {
    section(cloudView({ session: 'out', account: null, signInError: 'too_many_computers' }))
    expect(screen.getByTestId('cloud-sign-in-error')).toHaveTextContent('remove one you no longer use')
    cleanup()
    // Started without a connection: what is written here says nothing of the computers.
    section(cloudView({ computers: [] }))
    expect(screen.getByTestId('cloud-profile-work')).toBeInTheDocument()
    expect(screen.queryByTestId('cloud-computers')).toBeNull()
  })

  it.each([
    [{ error: 'server', detail: 'internal' }, 'The cloud could not do it. Try again in a while.', undefined],
    [{ error: 'refused', detail: 'format_mismatch' }, 'The cloud did not accept it.', undefined],
    [{ error: 'refused', detail: 'full' }, 'This profile is full. New changes stay on this computer until you remove a project from it.', undefined],
    [{ error: 'clone_failed', detail: 'The destination already exists.' }, 'The repository could not be cloned.', 'The destination already exists.'],
  ])('a refusal is told in words, never with a code of the server: %j', async (body, words, detail) => {
    section(cloudView(), () => ({ status: 409, body }))
    click('recovery-create')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(words, expect.objectContaining({ detail })))
  })

  it('says when a profile was last up to date only once it stopped being so', () => {
    const at = '2026-12-22T10:00:00Z'
    section(cloudView({ profiles: [profile('work', 'Work', { at }), profile('home', 'Home', { state: 'offline', at })] }))
    expect(screen.getByTestId('cloud-profile-work')).not.toHaveTextContent('last updated')
    expect(screen.getByTestId('cloud-profile-home')).toHaveTextContent('last updated')
  })

  it('on the other side the computer that waits is let in with its letters, or removed', async () => {
    const server = section(cloudView({ computers: [{ id: 'new', name: 'Laptop', platform: 'linux', state: 'pending', here: false, lastSeenAt: '', letters: 'KQXM' }] }))
    expect(screen.getByTestId('waiting-new')).toHaveTextContent('Laptop')
    click('let-in-new')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/computers/new/approve', body: { letters: 'KQXM' } }]))
    await waitFor(() => expect(screen.getByTestId('refuse-new')).not.toBeDisabled())
    click('refuse-new')
    await waitFor(() => expect(server.calls[1]).toMatchObject({ method: 'DELETE', path: '/computers/new' }))
  })

  it('renames a computer, and removes another one after asking; this one only leaves by signing out', async () => {
    const server = section(cloudView())
    expect(screen.getByTestId('computer-here')).toHaveTextContent('This computer')
    click('computer-more-here')
    expect(await screen.findByTestId('computer-rename-here')).toBeInTheDocument()
    expect(screen.queryByTestId('computer-remove-here')).toBeNull()
    fireEvent.click(screen.getByTestId('computer-rename-here'))
    fireEvent.change(await screen.findByTestId('cloud-name'), { target: { value: 'Studio' } })
    click('cloud-name-confirm')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'PATCH', path: '/computers/here', body: { name: 'Studio' } }]))
    await waitFor(() => expect(screen.queryByTestId('cloud-name-dialog')).toBeNull())
    await more('computer-more-office', 'computer-remove-office')
    expect(server.calls).toHaveLength(1)
    fireEvent.click(await screen.findByTestId('remove-computer-confirm'))
    await waitFor(() => expect(server.calls[1]).toMatchObject({ method: 'DELETE', path: '/computers/office' }))
  })

  it('shows the recovery code and closes only when the person says it is kept, and then says so', async () => {
    const server = section(cloudView(), (asked) => asked.path === '/recovery' ? { body: { code: 'WXYZ-1234' } } : undefined)
    click('recovery-create')
    expect(await screen.findByTestId('recovery-code')).toHaveTextContent('WXYZ-1234')
    expect(screen.getByTestId('recovery-dialog')).toHaveTextContent('nobody can recover it for you')
    expect(screen.getByTestId('recovery-close')).toBeDisabled()
    fireEvent.keyDown(screen.getByTestId('recovery-dialog'), { key: 'Escape' })
    expect(screen.getByTestId('recovery-dialog')).toBeInTheDocument()
    click('recovery-kept')
    // It is the closing that says it: the tick can be taken back.
    expect(server.calls.map(({ path }) => path)).toEqual(['/recovery'])
    click('recovery-close')
    await waitFor(() => expect(screen.queryByTestId('recovery-dialog')).toBeNull())
    expect(server.calls.slice(1)).toEqual([{ method: 'POST', path: '/recovery/kept', body: { code: 'WXYZ-1234' } }])
    expect(document.body.textContent).not.toContain('WXYZ-1234')
    await waitFor(() => expect(screen.getByTestId('recovery-create')).not.toBeDisabled())
    expect(notifyError).not.toHaveBeenCalled()
  })

  it.each(['before the code arrives', 'with the code on screen'])('a window closed %s never says that it is kept', async (when) => {
    const server = section(cloudView(), () => ({ body: { code: 'WXYZ-1234' } })), answer = globalThis.fetch
    let arrive = (): void => {}
    const held = new Promise<void>((resolve) => { arrive = resolve })
    vi.stubGlobal('fetch', async (...asked: Parameters<typeof fetch>) => { const said = await answer(...asked); await held; return said })
    click('recovery-create')
    if (when === 'with the code on screen') { arrive(); await screen.findByTestId('recovery-code'); click('recovery-kept') }
    cleanup()
    arrive()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(server.calls.map(({ path }) => path)).toEqual(['/recovery'])
  })

  it('replacing the recovery code asks first', async () => {
    const server = section(cloudView({ recovery: { exists: true } }), () => ({ body: { code: 'NEW' } }))
    click('recovery-create')
    expect(server.calls).toEqual([])
    fireEvent.click(await screen.findByTestId('recovery-replace-confirm'))
    expect(await screen.findByTestId('recovery-code')).toHaveTextContent('NEW')
  })

  it('leaving as the only computer explains what is lost, and offers a code first', async () => {
    const server = section(cloudView(), (asked) => asked.path === '/sign-out' && !(asked.body as { force?: boolean }).force ? { status: 409, body: { error: 'only_key', detail: '' } } : asked.path === '/recovery' ? { body: { code: 'CODE' } } : undefined)
    click('cloud-sign-out')
    fireEvent.click(await screen.findByTestId('sign-out-confirm'))
    expect(await screen.findByTestId('only-key-dialog')).toHaveTextContent('what is in the cloud is lost for good')
    expect(notifyError).not.toHaveBeenCalled()
    // Enter twice never loses the profiles.
    await waitFor(() => expect(screen.getByTestId('sign-out-create-code')).toHaveFocus())
    click('sign-out-create-code')
    expect(await screen.findByTestId('recovery-code')).toHaveTextContent('CODE')
    click('recovery-kept'); click('recovery-close')
    click('cloud-sign-out')
    fireEvent.click(await screen.findByTestId('sign-out-confirm'))
    fireEvent.click(await screen.findByTestId('sign-out-force'))
    await waitFor(() => expect(server.calls[server.calls.length - 1]).toEqual({ method: 'POST', path: '/sign-out', body: { force: true } }))
  })

  it('moves a local project to a profile, saying what goes and what stays', async () => {
    const server = section(cloudView({ projects: [cloudProject('c-shop', 'work', 'shop', { name: 'Shop' })] }))
    click('profile-share-work')
    expect(await screen.findByTestId('share-project-dialog')).toHaveTextContent('The files attached to a mission, what its agent remembers beyond the messages, the detail of the costs and the values of environment variables.')
    expect(screen.getByTestId('share-project')).toHaveTextContent('Blog')
    click('share-project-confirm')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/projects', body: { projectId: 'blog', profileId: 'work' } }]))
    await waitFor(() => expect(screen.queryByTestId('share-project-dialog')).toBeNull())
  })

  it('stops sharing here, or takes it out of the cloud for every computer, each after asking', async () => {
    const server = section(cloudView({ projects: [cloudProject('c-shop', 'work', 'shop', { name: 'Shop' })] }))
    await more('cloud-project-more-c-shop', 'cloud-project-leave-c-shop')
    expect(await screen.findByTestId('stop-sharing-dialog')).toHaveTextContent('it goes on as a local project')
    click('stop-sharing-confirm')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/projects/c-shop/leave', body: {} }]))
    await waitFor(() => expect(screen.queryByTestId('stop-sharing-dialog')).toBeNull())
    await more('cloud-project-more-c-shop', 'cloud-project-remove-c-shop')
    expect(await screen.findByTestId('stop-sharing-dialog')).toHaveTextContent('keeps its own copy as a local project')
    click('stop-sharing-confirm')
    await waitFor(() => expect(server.calls[1]).toMatchObject({ method: 'DELETE', path: '/projects/c-shop' }))
  })

  it('opens one that is not here: a new copy, a folder that has it, or a project of this computer', async () => {
    const server = section(cloudView({ projects: [cloudProject('c-api', 'work', null, { name: 'api' })] }), (asked) => asked.path.endsWith('/open') && 'path' in (asked.body as object) ? { status: 409, body: { error: 'other_repository', detail: 'github.com/acme/api' } } : undefined)
    click('cloud-project-open-c-api')
    // Beside the open project, unless they say otherwise.
    expect(await screen.findByTestId('open-path')).toHaveValue('/work/c-api')
    fireEvent.change(screen.getByTestId('open-path'), { target: { value: '/code/api' } })
    click('open-way-folder')
    fireEvent.change(screen.getByTestId('open-path'), { target: { value: '/code/other' } })
    click('open-project-confirm')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That folder is a different project. It has to be a copy of this repository:', expect.objectContaining({ detail: 'github.com/acme/api' })))
    click('open-way-project')
    expect(screen.getByTestId('open-project-confirm')).toBeDisabled()
    click('open-way-clone')
    expect(screen.getByTestId('open-path')).toHaveValue('/code/api')
    click('open-project-confirm')
    await waitFor(() => expect(screen.queryByTestId('open-project-dialog')).toBeNull())
    expect(server.calls.map(({ body }) => body)).toEqual([{ path: '/code/other' }, { destination: '/code/api' }])
  })

  it('opens a whole profile when several are not here, is the way back to it, and says what is missing for the ones that are', async () => {
    const apart = [cloudProject('api', 'work', null), cloudProject('web', 'work', null)]
    const server = section(cloudView({ projects: apart }), ({ path }) => path.includes('/missing') ? { body: { missing: { tools: [], providers: [], projects: [] } } } : undefined)
    expect(screen.getByTestId('profile-open-all-work')).toHaveTextContent('Open all here…')
    click('profile-open-all-work')
    expect(await screen.findByTestId('open-profile-dialog')).toHaveTextContent('Open Work on this computer')
    fireEvent.keyDown(screen.getByTestId('open-profile-dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('open-profile-dialog')).toBeNull())
    // With none here there is nothing to look at.
    click('profile-more-work')
    expect(await screen.findByTestId('profile-delete-work')).toBeInTheDocument()
    expect(screen.queryByTestId('profile-missing-work')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('profile-delete-work'), { key: 'Escape' })
    act(() => cloudStore.apply({ ...server.view, projects: [{ ...apart[0]!, projectId: 'shop' }, apart[1]!], opening: { profileId: 'work', folder: '/code', running: false, items: [{ id: 'api', name: 'api', state: 'opened', projectId: 'shop' }, { id: 'web', name: 'web', state: 'failed', why: 'clone_failed' }] } }))
    expect(screen.getByTestId('profile-open-all-work')).toHaveTextContent('Work: 1 project not opened')
    act(() => cloudStore.apply({ ...server.view, projects: [{ ...apart[0]!, projectId: 'shop' }, apart[1]!] }))
    expect(screen.queryByTestId('profile-open-all-work')).toBeNull()
    await more('profile-more-work', 'profile-missing-work')
    expect(await screen.findByTestId('missing-dialog')).toHaveTextContent('For the projects of Work that are open here.')
    expect(await screen.findByTestId('missing-nothing')).toBeInTheDocument()
  })

  it('a long clone can be left alone: it goes on, and its failure is told', async () => {
    let fail: () => void = () => {}
    const slow = new Promise<void>((resolve) => { fail = resolve })
    section(cloudView({ projects: [cloudProject('c-api', 'work', null, { name: 'api' })] }))
    const answer = fetch
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith('/open')) return answer(url, init)
      await slow
      return new Response(JSON.stringify({ error: 'clone_failed', detail: 'no access' }), { status: 502, headers: { 'Content-Type': 'application/json' } })
    }))
    click('cloud-project-open-c-api')
    fireEvent.click(await screen.findByTestId('open-project-confirm'))
    expect(await screen.findByText(/Cloning\./)).toBeInTheDocument()
    expect(screen.getByTestId('open-way-folder')).toBeDisabled()
    expect(screen.getByTestId('open-project-leave')).toHaveTextContent('Continue in the background')
    click('open-project-leave')
    await waitFor(() => expect(screen.queryByTestId('open-project-dialog')).toBeNull())
    await act(async () => fail())
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('The repository could not be cloned.', expect.anything()))
  })

  it('deletes a profile only after saying the projects stay on each computer', async () => {
    const server = section(cloudView({ profiles: [profile('work', 'Work', { state: 'attention', problem: { code: 'full' } })] }))
    expect(screen.getByTestId('profile-problem-work')).toHaveTextContent('This profile is full.')
    await more('profile-more-work', 'profile-delete-work')
    expect(await screen.findByTestId('delete-profile-dialog')).toHaveTextContent('Its projects stay on each computer that has them')
    expect(server.calls).toEqual([])
    click('delete-profile-confirm')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'DELETE', path: '/profiles/work', body: {} }]))
  })

  it('puts both texts of a clash side by side and settles it with either', async () => {
    const server = section(cloudView({ projects: [cloudProject('c-shop', 'work', 'shop', { name: 'Shop' })], conflicts: [conflict()] }))
    expect(screen.getByTestId('cloud-conflicts')).toHaveTextContent('1 change to decide')
    const row = screen.getByTestId('conflict-x1')
    expect(row).toHaveTextContent('Spec #12 “Export”')
    expect(row).toHaveTextContent('Criterion C3 · Text · Shop')
    expect(row).toHaveTextContent('From another computer · in use')
    expect(within(row).getByTestId('conflict-in-force')).toHaveTextContent('It takes 2 s.')
    expect(within(row).getByTestId('conflict-other')).toHaveTextContent('It takes 5 s.')
    click('conflict-keep-other-x1')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/conflicts/x1', body: { keep: 'other' } }]))
    await waitFor(() => expect(screen.getByTestId('conflict-keep-in-force-x1')).not.toBeDisabled())
    click('conflict-keep-in-force-x1')
    await waitFor(() => expect(server.calls[1]!.body).toEqual({ keep: 'in-force' }))
  })

  it('a clash that can only be read is copied and closed; also of a project that is only here now', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const server = section(cloudView({ conflicts: [conflict({ path: [], kept: null, other: { uid: 'u', card: {}, record: { title: 'Export', problem: 'It is lost.' } }, canChoose: false })] }))
    const row = screen.getByTestId('conflict-x1')
    // It is in no profile any more, and its name is still known.
    expect(row).toHaveTextContent('All of it · Shop')
    expect(within(row).getByTestId('conflict-in-force')).toHaveTextContent('Deleted')
    expect(within(row).getByTestId('conflict-other')).toHaveTextContent('Title: Export Problem: It is lost.')
    expect(row).toHaveTextContent('This one can only be read')
    expect(screen.queryByTestId('conflict-keep-other-x1')).toBeNull()
    click('conflict-copy-x1')
    await waitFor(() => expect(screen.getByTestId('conflict-copy-x1')).toHaveTextContent('Copied'))
    expect(writeText).toHaveBeenCalledWith('Title: Export\nProblem: It is lost.')
    fireEvent.click(screen.getByText('Close it'))
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/conflicts/x1', body: { keep: 'in-force' } }]))
  })

  it('says why the Spec does not take a choice, in the person’s words', async () => {
    section(cloudView({ conflicts: [conflict()] }), (asked) => asked.path === '/conflicts/x1' ? { status: 409, body: { error: 'invalid-state', detail: 'This Spec is closed.' } } : undefined)
    click('conflict-keep-other-x1')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('This Spec does not accept that change now.', expect.objectContaining({ detail: 'This Spec is closed.' })))
    expect(screen.getByTestId('conflict-x1')).toBeInTheDocument()
  })

  it('names the project that has a problem, and says when nothing goes into a profile', async () => {
    section(cloudView({ profiles: [profile('work', 'Work', { state: 'attention', pending: 1, problem: { code: 'too_large', detail: 'Shop #12' } })], projects: [cloudProject('c-shop', 'work', 'shop', { name: 'Shop' })] }), (asked) => asked.path === '/projects' ? { status: 409, body: { error: 'refused', detail: 'format' } } : undefined)
    expect(screen.getByTestId('profile-problem-work')).toHaveTextContent('Shop #12 is too big for the cloud.')
    click('profile-share-work')
    fireEvent.click(await screen.findByTestId('share-project-confirm'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringMatching(/^A newer version of Specrails wrote this profile/), expect.objectContaining({ detail: undefined })))
  })

  it('says what goes up later when a project is put in a profile without a connection', async () => {
    const server = section(cloudView(), (asked) => { if (asked.path !== '/projects') return undefined; server.view = { ...server.view, profiles: [profile('work', 'Work', { state: 'offline', pending: 3 })], projects: [cloudProject('c-blog', 'work', 'blog', { name: 'Blog' })] }; return { body: { id: 'c-blog' } } })
    click('profile-share-work')
    fireEvent.click(await screen.findByTestId('share-project-confirm'))
    await waitFor(() => expect(info).toHaveBeenCalledWith('It is in the profile. It finishes going up by itself when there is a connection.'))
    expect(screen.getByTestId('cloud-profile-work')).toHaveTextContent('No connection: 3 changes to upload')
  })

  it('says which computer changed its key and lets the person remove it; the rest without alarm', async () => {
    const server = section(cloudView({ untrusted: [{ id: 'office', name: 'Office', why: 'other_key' }, { id: 'gone', name: 'Old', why: 'removed' }] }))
    expect(screen.getByTestId('untrusted-office')).toHaveTextContent('a different key for it than the one you checked')
    expect(screen.getByTestId('untrusted-gone')).toHaveTextContent('You do not have to do anything.')
    expect(screen.queryByTestId('untrusted-remove-gone')).toBeNull()
    click('untrusted-remove-office')
    expect(server.calls).toEqual([])
    fireEvent.click(await screen.findByTestId('remove-computer-confirm'))
    await waitFor(() => expect(server.calls).toEqual([{ method: 'DELETE', path: '/computers/office', body: {} }]))
  })

  it('tells what happened by itself until it is dismissed, also after opening it again', () => {
    const view = cloudView({ recent: [{ at: '2026-12-22T10:00:00Z', projectId: 'shop', code: 'renumbered', kind: 'spec', from: '7', to: '9' }, { at: '2026-12-22T09:00:00Z', projectId: 'shop', code: 'taken', item: { chain: 'K1' }, computer: 'Office' }] })
    fakeCloud(view)
    const { unmount } = render(<ProfilesSection />)
    expect(screen.getAllByTestId('cloud-notice').map((row) => row.textContent)).toEqual([expect.stringContaining('Spec #7 is now #9'), expect.stringContaining('Chain K1 is now being built on Office')])
    fireEvent.click(screen.getAllByTestId('cloud-notice-dismiss')[0]!)
    expect(screen.getAllByTestId('cloud-notice')).toHaveLength(1)
    unmount()
    render(<ProfilesSection />)
    expect(screen.getAllByTestId('cloud-notice')).toHaveLength(1)
  })
})
