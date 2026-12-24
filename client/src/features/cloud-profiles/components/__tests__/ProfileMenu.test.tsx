import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { OPEN_APP_SETTINGS_EVENT } from '../../../../lib/app-settings-events'
import { cloudStore } from '../../lib/cloud-store'
import type { CloudView } from '../../lib/types'
import { cloudProject, cloudView, fakeCloud, profile } from '../../lib/__tests__/cloud-fixtures'

const openExternalUrl = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../../../../lib/tauri-shell', () => ({ openExternalUrl, isTauri: () => false }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn(), isLoading: false }) }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', () => ({ notifyError }))
import { ProfileMenu } from '../ProfileMenu'

const menu = (view: CloudView, answer?: Parameters<typeof fakeCloud>[1]) => { const server = fakeCloud(view, answer); render(<ProfileMenu />); return server }
const open = () => fireEvent.click(screen.getByTestId('profile-menu'))
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('the profile menu', () => {
  it('does not exist while it is switched off', () => {
    const { container } = render(<ProfileMenu />)
    expect(container).toBeEmptyDOMElement()
  })

  it('names what is shown and says how up to date each profile is', () => {
    menu(cloudView({ active: 'work', profiles: [profile('work', 'Work'), profile('home', 'Home', { state: 'syncing', pending: 3 }), profile('client', 'Client', { state: 'offline', pending: 2 })] }))
    expect(screen.getByRole('button', { name: 'Profile: Work' })).toBeInTheDocument()
    open()
    expect(screen.getByTestId('profile-work')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('profile-work')).toHaveTextContent('WorkUp to date')
    expect(screen.getByTestId('profile-home')).toHaveTextContent('Uploading 3 changes')
    expect(screen.getByTestId('profile-client')).toHaveTextContent('No connection: 2 changes to upload')
    expect(screen.getByTestId('profile-local')).not.toHaveAttribute('aria-current')
    expect(screen.getByTestId('profile-all')).toBeInTheDocument()
  })

  it('is walked with the keyboard, profiles included', async () => {
    menu(cloudView({ active: 'work' }))
    open()
    await waitFor(() => expect(screen.getByTestId('profile-local')).toHaveFocus())
    for (const id of ['profile-work', 'profile-all', 'profile-new', 'profile-manage', 'profile-local']) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      expect(screen.getByTestId(id)).toHaveFocus()
    }
  })

  it('is the way back to a profile that is being opened, also with the sidebar folded', async () => {
    menu(cloudView({ projects: [cloudProject('shop', 'work', null), cloudProject('notes', 'work', null)], opening: { profileId: 'work', folder: '/code', running: true, items: [{ id: 'shop', name: 'shop', state: 'opening' }, { id: 'notes', name: 'notes', state: 'waiting' }] } }))
    open()
    expect(screen.getByTestId('profile-opening')).toHaveTextContent('Opening Work: 0 of 2')
    fireEvent.click(screen.getByTestId('profile-opening'))
    expect(await screen.findByTestId('open-profile-dialog')).toHaveTextContent('Opening Work')
    fireEvent.click(screen.getByTestId('open-profile-leave'))
    await waitFor(() => expect(screen.queryByTestId('open-profile-dialog')).toBeNull())
  })

  it('chooses a profile', async () => {
    const server = menu(cloudView())
    open()
    fireEvent.click(screen.getByTestId('profile-work'))
    await waitFor(() => expect(server.calls).toEqual([{ method: 'PUT', path: '/active', body: { active: 'work' } }]))
  })

  it('marks the lack of connection, and what needs the person before it', () => {
    menu(cloudView({ active: 'work', profiles: [profile('work', 'Work', { state: 'offline', pending: 1 })] }))
    expect(screen.getByTestId('profile-menu-offline')).toBeInTheDocument()
    expect(screen.getByTestId('profile-menu')).toHaveAccessibleName('Profile: Work. No connection')
    act(() => cloudStore.apply(cloudView({ active: 'work', conflicts: [{ id: 'x', projectId: null, about: { kind: 'preferences' }, path: ['theme'], kept: 'a', other: 'b', inForce: 'here', at: '' }] })))
    expect(screen.getByTestId('profile-menu-attention')).toBeInTheDocument()
    expect(screen.getByTestId('profile-menu')).toHaveAccessibleName('Profile: Work. Needs your attention')
    open()
    expect(screen.getByTestId('profile-manage')).toHaveTextContent('1 change to decide')
  })

  it('marks Local when something of a project that is only here waits to be decided', () => {
    const clash = { id: 'x-1', projectId: 'left', about: { kind: 'spec' as const, key: '7', title: 'Export' }, path: ['title'], kept: 'a', other: 'b', inForce: 'here' as const, canChoose: true, at: '2026-12-22T09:00:00Z' }
    menu(cloudView({ active: 'work', conflicts: [clash] }))
    open()
    expect(screen.getByTestId('profile-local')).toHaveTextContent('Needs your attention')
    expect(screen.getByTestId('profile-work')).toHaveTextContent('Up to date')
    // Signed out too, with the way to it.
    act(() => cloudStore.apply(cloudView({ session: 'out', account: null, profiles: [], projects: [], conflicts: [clash] })))
    expect(screen.getByTestId('profile-manage')).toHaveTextContent('1 change to decide')
    act(() => cloudStore.apply(cloudView({ session: 'out', account: null, profiles: [], projects: [] })))
    expect(screen.queryByTestId('profile-manage')).toBeNull()
  })

  it('says a computer is waiting to be let in, and goes where it is let in', () => {
    const opened = vi.fn()
    window.addEventListener(OPEN_APP_SETTINGS_EVENT, opened)
    menu(cloudView({ computers: [{ id: 'n', name: 'Laptop', platform: 'linux', state: 'pending', here: false, lastSeenAt: '', letters: 'KQXM' }] }))
    open()
    expect(screen.getByTestId('profile-manage')).toHaveTextContent('Laptop is waiting for you to let it in')
    fireEvent.click(screen.getByTestId('profile-manage'))
    expect((opened.mock.calls[0]![0] as CustomEvent<{ section: string }>).detail.section).toBe('profiles')
    window.removeEventListener(OPEN_APP_SETTINGS_EVENT, opened)
  })

  it('signed out offers only Local and signing in, in the browser', async () => {
    menu(cloudView({ session: 'out', account: null, profiles: [], computers: [] }), (asked) => asked.path === '/sign-in' ? { body: { url: 'https://github.test/login' } } : undefined)
    open()
    expect(screen.getByTestId('profile-local')).toBeInTheDocument()
    expect(screen.queryByTestId('profile-all')).toBeNull()
    expect(screen.queryByTestId('profile-new')).toBeNull()
    expect(screen.getByTestId('profile-sign-in')).toHaveTextContent('To keep the projects you choose in step between your computers.')
    fireEvent.click(screen.getByTestId('profile-privacy'))
    expect(openExternalUrl).toHaveBeenCalledWith('https://specrails.dev/privacy')
    open()
    fireEvent.click(screen.getByTestId('profile-sign-in'))
    await waitFor(() => expect(openExternalUrl).toHaveBeenCalledWith('https://github.test/login'))
    open()
    expect(await screen.findByTestId('profile-sign-in-waiting')).toHaveTextContent('Finish signing in in your browser')
    // Its outcome arrives by itself.
    act(() => cloudStore.apply(cloudView({ session: 'waiting', profiles: [profile('work', null)] })))
    expect(screen.getByTestId('profile-waiting')).toHaveTextContent('Another of your computers has to let this one in.')
    // Signed out later on, nothing is under way in the browser.
    act(() => cloudStore.apply(cloudView({ session: 'out', account: null, profiles: [], computers: [] })))
    expect(screen.getByTestId('profile-sign-in')).toBeInTheDocument()
  })

  it('creates a profile and chooses it; a refusal is said in plain words', async () => {
    let taken = true
    const server = menu(cloudView(), (asked) => asked.path !== '/profiles' ? undefined : taken ? { status: 409, body: { error: 'profile_exists', detail: 'There is one.' } } : { body: { id: 'p2' } })
    open()
    fireEvent.click(screen.getByTestId('profile-new'))
    fireEvent.change(await screen.findByTestId('cloud-name'), { target: { value: ' Home ' } })
    fireEvent.click(screen.getByTestId('cloud-name-confirm'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('You already have a profile with that name.', expect.anything()))
    expect(screen.getByTestId('cloud-name-dialog')).toBeInTheDocument()
    taken = false
    fireEvent.click(screen.getByTestId('cloud-name-confirm'))
    await waitFor(() => expect(screen.queryByTestId('cloud-name-dialog')).toBeNull())
    expect(server.calls.slice(1)).toEqual([{ method: 'POST', path: '/profiles', body: { name: 'Home' } }, { method: 'PUT', path: '/active', body: { active: 'p2' } }])
  })
})
