/** Who opens the profiles: removing a computer, letting a phone in, changing the keys, and the ways out of a profile that waits. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import { cloudStore } from '../../lib/cloud-store'
import type { CloudView, ComputerView } from '../../lib/types'
import { cloudView, fakeCloud, profile } from '../../lib/__tests__/cloud-fixtures'

vi.mock('../../../../lib/tauri-shell', () => ({ openExternalUrl: vi.fn(async () => true), isTauri: () => false }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [], activeProjectId: null, setActiveProjectId: vi.fn(), isLoading: false }) }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', () => ({ notifyError }))
const info = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { info } }))
import { ProfilesSection } from '../ProfilesSection'

const computer = (id: string, name: string, over: Partial<ComputerView> = {}): ComputerView => ({ id, name, platform: 'linux', state: 'approved', here: false, lastSeenAt: '2026-12-22T09:00:00Z', ...over })
const HERE = computer('here', 'This Mac', { here: true }), OFFICE = computer('office', 'Office', { compared: true, compare: 'ZWVT-1234' }), TOWER = computer('tower', 'Tower', { compare: 'KQXM-ABCD' })
const NO_KEYS = { kept: [], without: [], stops: [] }
/** What is paired directly with this computer (without `phones`, that cannot be read), and whether it stays when it is cut. */
interface Paired { phones?: Array<{ id: string; name: string; createdAt: string; lastSeenAt: string | null; revoked: boolean }>; stays?: boolean }
/** `then`: how the view is after each thing that is asked. */
function section(view: Partial<CloudView>, then: Record<string, Partial<CloudView> | { status: number; error: string; detail?: string }> = {}, paired: Paired = {}) {
  const server = fakeCloud(cloudView(view), ({ method, path }) => {
    if (/\/api\/mobile\/devices/.test(path)) return method === 'GET' ? { status: paired.phones ? 200 : 500, body: { devices: paired.phones } } : { status: paired.stays ? 500 : 200, body: { ok: true } }
    if (method === 'GET' && path === '/orders') return { body: { orders: [], next: null } }
    const after = then[`${method} ${path}`]
    if (after && 'error' in after) return { status: after.status as number, body: { error: after.error, detail: after.detail ?? '' } }
    if (after) server.view = { ...server.view, ...after as Partial<CloudView> }
    return path === '/recovery' ? { body: { cloud: server.view, code: 'WXYZ-1234' } } : after && { body: { cloud: server.view } }
  })
  render(<ProfilesSection />)
  return server
}
const asked = (server: ReturnType<typeof fakeCloud>): string[] => server.calls.map(({ method, path }) => `${method} ${path.replace(/^.*\/api\/mobile/, 'direct:')}`)
const click = (id: string) => fireEvent.click(screen.getByTestId(id))
const more = async (id: string, item: string) => { click(`computer-more-${id}`); fireEvent.click(await screen.findByTestId(`computer-${item}-${id}`)) }
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.clear() })

describe('removing a computer', () => {
  it('says what goes with it and whom it leaves out, and the new recovery code is there right after', async () => {
    const server = section(
      { computers: [HERE, OFFICE, TOWER], recovery: { exists: true }, keys: { kept: [], without: [{ id: 'tower', name: 'Tower' }], stops: [{ id: 'office', name: 'Office' }, { id: 'loft', name: 'Loft' }] } },
      { 'DELETE /computers/office': { computers: [HERE, TOWER], recovery: { exists: false } }, 'POST /recovery/kept': { recovery: { exists: true } } })
    await more('office', 'remove')
    const dialog = await screen.findByTestId('remove-computer-dialog')
    expect(dialog).toHaveTextContent('the keys of your profiles change: nothing written from now on opens there.')
    expect(dialog).toHaveTextContent('What it had already downloaded stays on it')
    expect(dialog).toHaveTextContent('The recovery code you kept stops working. You get the new one right after.')
    expect(screen.getByTestId('keys-without')).toHaveTextContent(/until you compare them: Tower\.$/)
    // The one that goes stops anyway.
    expect(screen.getByTestId('keys-stops')).toHaveTextContent('They may have an earlier version of Specrails: Loft. Until you update it')
    expect(asked(server)).toEqual([])
    click('remove-computer-confirm')
    expect(await screen.findByTestId('recovery-code')).toHaveTextContent('WXYZ-1234')
    expect(screen.queryByTestId('remove-computer-dialog')).toBeNull()
    click('recovery-kept'); click('recovery-close')
    await waitFor(() => expect(asked(server)).toEqual(['DELETE /computers/office', 'POST /recovery', 'POST /recovery/kept']))
  })

  it('says that the phone ends it, and that until then it may still hear from the one that goes, only while a phone may be hearing', async () => {
    const phone = (over: Partial<ComputerView> = {}) => computer('phone', 'My phone', { phone: true, compared: true, ...over }), notices = { on: false, sends: true }
    const removing = async (id: string, others: ComputerView[]) => { cleanup(); section({ computers: [HERE, OFFICE, ...others], keys: NO_KEYS }, {}, { phones: [] }); await more(id, 'remove'); return screen.findByTestId('remove-computer-dialog') }
    const words = 'Open Companion to finish removing it. Until then it could still send notices to your phone.'
    expect(await removing('office', [phone({ notices })])).toHaveTextContent(words)
    // Without its letters, this computer does not know what that phone takes.
    expect(await removing('office', [phone({ compared: undefined })])).toHaveTextContent(words)
    // Compared, and nothing of it: that cloud never carried any. One that waits was given nothing.
    expect(await removing('office', [phone(), phone({ id: 'new', state: 'pending', compared: undefined })])).not.toHaveTextContent('Open Companion')
    expect(await removing('office', [])).not.toHaveTextContent('Open Companion')
    // What is removed is the phone itself.
    expect(await removing('phone', [phone({ notices })])).not.toHaveTextContent('Open Companion')
  })

  it('makes no code where there was none, or where it goes on working', async () => {
    const server = section({ computers: [HERE, OFFICE], recovery: { exists: true }, keys: NO_KEYS }, { 'DELETE /computers/office': { computers: [HERE] } })
    await more('office', 'remove')
    fireEvent.click(await screen.findByTestId('remove-computer-confirm'))
    await waitFor(() => expect(screen.queryByTestId('remove-computer-dialog')).toBeNull())
    expect(asked(server)).toEqual(['DELETE /computers/office'])
  })

  it('says that the keys do not change with a cloud that does not know how to', async () => {
    section({ computers: [HERE, OFFICE], recovery: { exists: true } })
    expect(screen.queryByTestId('cloud-keys')).toBeNull()
    await more('office', 'remove')
    const dialog = await screen.findByTestId('remove-computer-dialog')
    expect(dialog).toHaveTextContent('The keys of your profiles do not change, because this cloud does not know how to yet')
    expect(dialog).toHaveTextContent('If the recovery code was created on it')
    expect(dialog).not.toHaveTextContent('nothing written from now on opens there')
  })

  it('that is the only one that opens a profile is not removed, and says what to do', async () => {
    const server = section({ computers: [HERE, OFFICE], recovery: { exists: true }, keys: NO_KEYS }, { 'DELETE /computers/office': { status: 409, error: 'only_key_there', detail: 'Office' } })
    await more('office', 'remove')
    fireEvent.click(await screen.findByTestId('remove-computer-confirm'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('It is the only one that can open one of your profiles, so it has not been removed.'), expect.anything()))
    expect(asked(server)).toEqual(['DELETE /computers/office'])
    expect(screen.getByTestId('computer-office')).toBeInTheDocument()
  })
})

describe('a phone', () => {
  const NEW = computer('new', 'My phone', { phone: true, state: 'pending', letters: 'KQXM-ABCD' }), OLD = computer('old', 'Old phone', { phone: true, compared: true })
  const LETS = { 'POST /computers/new/approve': { computers: [HERE, OFFICE, { ...NEW, state: 'approved' as const, letters: undefined }, OLD] }, 'DELETE /computers/old': { computers: [HERE, OFFICE, { ...NEW, state: 'approved' as const }], recovery: { exists: false } } }

  it('comes in after saying what it reads and what changes, and the one it replaces goes then', async () => {
    const server = section({ computers: [HERE, OFFICE, NEW, OLD], recovery: { exists: true }, keys: { ...NO_KEYS, stops: [{ id: 'office', name: 'Office' }] } }, LETS)
    // It is not among the computers that wait: what it is asked is something else.
    expect(screen.queryByTestId('cloud-waiting')).toBeNull()
    expect(within(screen.getByTestId('cloud-waiting-phones')).queryByTestId('let-in-new')).toBeNull()
    click('look-new')
    const dialog = await screen.findByTestId('let-phone-in')
    expect(dialog).toHaveTextContent('It will be able to read every project and every mission of all your profiles.')
    expect(dialog).toHaveTextContent('from then on they need this version of Specrails or a newer one')
    expect(screen.getByTestId('keys-stops')).toHaveTextContent('Office')
    expect(within(dialog).getByTestId('letters')).toHaveTextContent('KQXM-ABCD')
    fireEvent.pointerDown(screen.getByTestId('phone-replaces'), { button: 0, pointerType: 'mouse' })
    fireEvent.click(screen.getByTestId('phone-replaces'))
    fireEvent.click(await screen.findByRole('option', { name: 'Old phone' }))
    expect(asked(server)).toEqual([])
    await screen.findByTestId('paired-none')
    click('let-phone-in-confirm')
    expect(await screen.findByTestId('recovery-code')).toHaveTextContent('WXYZ-1234')
    expect(asked(server)).toEqual(['POST /computers/new/approve', 'DELETE /computers/old', 'POST /recovery'])
    expect(server.calls[0]!.body).toEqual({ letters: 'KQXM-ABCD' })
    expect(screen.queryByTestId('let-phone-in')).toBeNull()
  })

  it('asks this computer for nothing unless that is turned on too, and only once it is in', async () => {
    const ready = { ready: true, from: [], sent: [] }, view = { computers: [HERE, NEW, OLD], keys: NO_KEYS, orders: ready }
    let server = section(view, LETS)
    click('look-new')
    expect(await screen.findByRole('switch', { name: 'Let it ask this computer for things' })).toHaveAttribute('aria-checked', 'false')
    click('let-phone-in-confirm')
    await waitFor(() => expect(screen.queryByTestId('let-phone-in')).toBeNull())
    expect(asked(server)).toEqual(['POST /computers/new/approve'])

    cleanup()
    server = section(view, LETS)
    click('look-new')
    const dialog = await screen.findByTestId('let-phone-in')
    for (const words of ['Whoever uses My phone will be able to build, schedule, stop, answer, deliver and discard Specs on this computer', 'what they spend counts here', 'You can change it later, on this page.']) expect(dialog).toHaveTextContent(words)
    click('phone-asks')
    expect(dialog).toHaveTextContent('only runs the commands of the project that are already accepted on this computer')
    expect(dialog).toHaveTextContent('you can also merge, and change the settings')
    fireEvent.click(screen.getByTestId('phone-replaces'))
    fireEvent.click(await screen.findByRole('option', { name: 'Old phone' }))
    await screen.findByTestId('paired-none')
    expect(asked(server)).toEqual([])
    click('let-phone-in-confirm')
    await waitFor(() => expect(asked(server)).toEqual(['POST /computers/new/approve', 'PUT /computers/new/orders', 'DELETE /computers/old']))
    expect(server.calls[1]!.body).toEqual({ accept: true })
  })

  it('that does not come in is not accepted anything, and one whose orders could not be turned on is in all the same', async () => {
    const view = { computers: [HERE, NEW], keys: NO_KEYS, orders: { ready: true, from: [], sent: [] } }
    let server = section(view, { 'POST /computers/new/approve': { status: 409, error: 'letters_differ' } })
    click('look-new'); fireEvent.click(await screen.findByTestId('phone-asks')); click('let-phone-in-confirm')
    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    expect(asked(server)).toEqual(['POST /computers/new/approve'])

    cleanup(); notifyError.mockClear()
    server = section(view, { ...LETS, 'PUT /computers/new/orders': { status: 409, error: 'not_compared' } })
    click('look-new'); fireEvent.click(await screen.findByTestId('phone-asks')); click('let-phone-in-confirm')
    await waitFor(() => expect(screen.queryByTestId('let-phone-in')).toBeNull())
    expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('First compare the letters of both'), expect.anything())
    expect(screen.getByTestId('accept-new')).toHaveAttribute('aria-checked', 'false')
  })

  it('is asked nothing about it with a cloud that does not carry orders', async () => {
    section({ computers: [HERE, NEW], keys: NO_KEYS })
    click('look-new')
    await screen.findByTestId('let-phone-in')
    expect(screen.queryByTestId('phone-asks')).toBeNull()
  })

  describe('that is also paired directly with a computer', () => {
    const direct = (id: string, name: string, revoked = false) => ({ id, name, createdAt: '2026-12-01 09:00:00', lastSeenAt: null, revoked })
    const PAIRED = { phones: [direct('d1', 'iPhone'), direct('d2', 'Tablet'), direct('d3', 'Long gone', true)] }
    const view = { computers: [HERE, OFFICE, OLD], keys: NO_KEYS }, GOES = { 'DELETE /computers/old': { computers: [HERE, OFFICE] } }
    const removeOld = async () => { await more('old', 'remove'); return screen.findByTestId('remove-computer-dialog') }

    it('is told when it is removed, and the one that the person marks is cut before the cloud is asked', async () => {
      const server = section(view, GOES, PAIRED), dialog = await removeOld()
      const list = await within(dialog).findByRole('group', { name: 'Paired directly with this computer' })
      expect(list).toHaveTextContent('that goes on after you remove it from your account')
      expect(list).toHaveTextContent('If you paired it with other computers, remove it on each of them, in Settings > Mobile.')
      expect(list).not.toHaveTextContent('Long gone')
      // Nobody knows which one it is: it is not guessed.
      for (const box of within(list).getAllByRole('checkbox')) expect(box).not.toBeChecked()
      fireEvent.click(within(list).getByRole('checkbox', { name: /^Tablet/ })); fireEvent.click(within(list).getByRole('checkbox', { name: /^iPhone/ })); fireEvent.click(within(list).getByRole('checkbox', { name: /^Tablet/ }))
      expect(asked(server)).toEqual([])
      click('remove-computer-confirm')
      await waitFor(() => expect(screen.queryByTestId('remove-computer-dialog')).toBeNull())
      expect(asked(server)).toEqual(['DELETE direct:/devices/d1', 'DELETE /computers/old'])
    })

    /** The list of paired phones arrives when it is told to. */
    const slowly = (): (() => void) => {
      const answer = fetch
      let arrives = (): void => {}
      const list = new Promise<void>((resolve) => { arrives = resolve })
      vi.stubGlobal('fetch', async (...asks: Parameters<typeof fetch>) => { if (String(asks[0]).endsWith('/devices')) await list; return answer(...asks) })
      return () => arrives()
    }

    it('cannot be confirmed before the person sees the list, whatever it says, and nothing is left on its way after a no', async () => {
      for (const paired of [PAIRED, { phones: [] }, {}]) {
        const server = section(view, GOES, paired), arrive = slowly(), dialog = await removeOld()
        expect(within(dialog).getByRole('status')).toHaveTextContent('Loading')
        expect(screen.getByTestId('remove-computer-confirm')).toBeDisabled()
        click('remove-computer-confirm'); arrive()
        await waitFor(() => expect(screen.getByTestId('remove-computer-confirm')).toBeEnabled())
        expect(screen.getByTestId(paired.phones?.length ? 'paired-here' : 'paired-none')).toBeInTheDocument()
        expect(asked(server)).toEqual([])
        cleanup()
      }
      const server = section(view, GOES, { phones: [] }), arrive = slowly()
      await removeOld(); click('remove-computer-confirm'); fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); arrive()
      await waitFor(() => expect(screen.queryByTestId('remove-computer-dialog')).toBeNull())
      await act(async () => {})
      expect(asked(server)).toEqual([])
    })

    it('goes on being asked about when another computer takes it out meanwhile, and what was marked is cut', async () => {
      const server = section(view, GOES, PAIRED), dialog = await removeOld()
      fireEvent.click(await screen.findByTestId('paired-d1'))
      expect(within(dialog).getByRole('status')).toHaveTextContent('Paired directly with this computer: iPhone, Tablet')
      act(() => { cloudStore.apply(cloudView({ computers: [HERE, OFFICE], keys: NO_KEYS })) })
      expect(screen.getByTestId('paired-d1')).toBeChecked()
      click('remove-computer-confirm')
      await waitFor(() => expect(asked(server)).toEqual(['DELETE direct:/devices/d1', 'DELETE /computers/old']))
    })

    it('is cut also when the cloud does not answer, and leaves the account also when it could not be cut, which is said', async () => {
      let server = section(view, { 'DELETE /computers/old': { status: 503, error: 'unreachable' } }, PAIRED)
      await removeOld(); fireEvent.click(await screen.findByTestId('paired-d1')); click('remove-computer-confirm')
      await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
      expect(asked(server)).toEqual(['DELETE direct:/devices/d1', 'DELETE /computers/old'])

      cleanup(); notifyError.mockClear()
      server = section(view, GOES, { ...PAIRED, stays: true })
      await removeOld(); fireEvent.click(await screen.findByTestId('paired-d1')); click('remove-computer-confirm')
      await waitFor(() => expect(notifyError).toHaveBeenCalledWith('iPhone is still paired with this computer. Remove it in Settings > Mobile.', expect.anything()))
      await waitFor(() => expect(asked(server)).toEqual(['DELETE direct:/devices/d1', 'DELETE /computers/old']))
      // The notice outlives the question, and tries again from there.
      act(() => { (notifyError.mock.calls[0]![1] as { retry: () => void }).retry() })
      await waitFor(() => expect(asked(server).at(-1)).toBe('DELETE direct:/devices/d1'))
    })

    it('says where to look when this computer has none, and when its list cannot be read', async () => {
      section(view, GOES, { phones: [] }); await removeOld()
      expect(await screen.findByTestId('paired-none')).toHaveTextContent('This computer has none paired. If you paired it with others, remove it on each of them')
      cleanup(); section(view, GOES); await removeOld()
      expect(await screen.findByTestId('paired-none')).toHaveTextContent('The list of this computer did not open: look in Settings > Mobile')
    })

    it('is told of the one that another takes the place of too, and not of a computer', async () => {
      const server = section({ computers: [HERE, OFFICE, NEW, OLD], keys: NO_KEYS }, LETS, PAIRED)
      click('look-new'); await screen.findByTestId('let-phone-in')
      expect(screen.queryByTestId('paired-here')).toBeNull()
      fireEvent.click(screen.getByTestId('phone-replaces')); fireEvent.click(await screen.findByRole('option', { name: 'Old phone' }))
      fireEvent.click(await screen.findByTestId('paired-d2')); click('let-phone-in-confirm')
      await waitFor(() => expect(asked(server)).toEqual(['POST /computers/new/approve', 'DELETE direct:/devices/d2', 'DELETE /computers/old']))

      // What is marked belongs to the one it was marked for.
      cleanup()
      const both = section({ computers: [HERE, NEW, OLD, computer('older', 'Older phone', { phone: true, compared: true })], keys: NO_KEYS }, LETS, PAIRED)
      const replace = async (name: string) => { fireEvent.click(screen.getByTestId('phone-replaces')); fireEvent.click(await screen.findByRole('option', { name })) }
      click('look-new'); await screen.findByTestId('let-phone-in')
      await replace('Older phone'); fireEvent.click(await screen.findByTestId('paired-d1'))
      await replace('Old phone'); expect(await screen.findByTestId('paired-d1')).not.toBeChecked()
      click('let-phone-in-confirm')
      await waitFor(() => expect(asked(both)).toEqual(['POST /computers/new/approve', 'DELETE /computers/old']))

      cleanup(); section(view, GOES, PAIRED)
      await more('office', 'remove'); await screen.findByTestId('remove-computer-dialog')
      await act(async () => {})
      expect(screen.queryByTestId('paired-here')).toBeNull(); expect(screen.queryByTestId('paired-none')).toBeNull()
    })
  })

  it('that is not let in leaves the old one where it was', async () => {
    const server = section({ computers: [HERE, NEW, OLD], keys: NO_KEYS }, { 'POST /computers/new/approve': { status: 409, error: 'keys_busy' } })
    click('look-new')
    fireEvent.click(await screen.findByTestId('phone-replaces'))
    fireEvent.click(await screen.findByRole('option', { name: 'Old phone' }))
    await screen.findByTestId('paired-none')
    click('let-phone-in-confirm')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('Nothing was lost: try again in a moment.'), expect.anything()))
    expect(asked(server)).toEqual(['POST /computers/new/approve'])
    // The question is still there, to try again.
    expect(screen.getByTestId('let-phone-in')).toBeInTheDocument()
  })

  it('that another computer let in has its letters compared in the app, not in a window it does not have', async () => {
    const server = section({ computers: [HERE, computer('old', 'Old phone', { phone: true, compare: 'KQXM-ABCD' })], keys: NO_KEYS }, { 'POST /computers/old/compare': { computers: [HERE, OLD] } })
    await more('old', 'compare')
    const dialog = await screen.findByTestId('compare-letters')
    expect(dialog).toHaveTextContent('On Old phone, open Settings > Cloud in the app and tap this computer.')
    expect(dialog).toHaveTextContent('the phone does not get the new keys')
    expect(dialog).toHaveTextContent('accepts no orders from it')
    expect(dialog).not.toHaveTextContent('Settings > Profiles')
    click('compare-letters-same')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'POST', path: '/computers/old/compare', body: { letters: 'KQXM-ABCD' } }]))
  })

  it('more than fit is told with what to do', async () => {
    section({ computers: [HERE, NEW], keys: NO_KEYS }, { 'POST /computers/new/approve': { status: 409, error: 'too_many_phones' } })
    click('look-new'); fireEvent.click(await screen.findByTestId('let-phone-in-confirm'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('Remove one you no longer use'), expect.anything()))
  })

  it('without its letters on screen cannot come in, and one that nobody recognizes goes', async () => {
    const server = section({ computers: [HERE, { ...NEW, letters: undefined }], keys: NO_KEYS })
    click('look-new')
    expect(await screen.findByTestId('let-phone-in-confirm')).toBeDisabled()
    expect(screen.queryByTestId('phone-replaces')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('let-phone-in'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('let-phone-in')).toBeNull())
    click('refuse-new')
    await waitFor(() => expect(asked(server)).toEqual(['DELETE /computers/new']))
  })

  it('that is in is listed apart from the computers, with when it was seen, and can be removed', async () => {
    const server = section({ computers: [HERE, OFFICE, OLD], keys: NO_KEYS }, { 'DELETE /computers/old': { computers: [HERE, OFFICE] } })
    expect(within(screen.getByTestId('cloud-computers')).queryByText('Old phone')).toBeNull()
    expect(within(screen.getByTestId('cloud-phones')).getByTestId('computer-old')).toHaveTextContent(/Last seen .+ ago/)
    await more('old', 'remove')
    expect(await screen.findByTestId('remove-computer-dialog')).toHaveTextContent('Remove Old phone?')
    click('remove-computer-confirm')
    await waitFor(() => expect(asked(server)).toEqual(['DELETE /computers/old']))
    await waitFor(() => expect(screen.queryByTestId('cloud-phones')).toBeNull())
  })
})

describe('the keys', () => {
  it('change when the person wants, who is told who may still open what is written', async () => {
    const server = section({ computers: [HERE, OFFICE], keys: { kept: [{ id: 'x', name: 'Stolen' }], without: [], stops: [] } }, { 'POST /keys': { keys: NO_KEYS } })
    expect(screen.getByTestId('keys-kept')).toHaveTextContent('they could still open what is written: Stolen.')
    click('change-keys')
    expect(await screen.findByTestId('change-keys-dialog')).toHaveTextContent('The recovery code goes on working.')
    expect(asked(server)).toEqual([])
    click('change-keys-confirm')
    await waitFor(() => expect(info).toHaveBeenCalledWith('The keys of your profiles are new ones now.'))
    expect(asked(server)).toEqual(['POST /keys'])
    expect(screen.queryByTestId('keys-kept')).toBeNull()
  })

  it('that did not change are not said to be new', async () => {
    section({ keys: NO_KEYS }, { 'POST /keys': { status: 503, error: 'offline' } })
    click('change-keys')
    fireEvent.click(await screen.findByTestId('change-keys-confirm'))
    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    expect(info).not.toHaveBeenCalled()
  })

  it('that were made with something of this code ask for another one', () => {
    section({ recovery: { exists: true, renew: true }, keys: NO_KEYS })
    expect(screen.getByTestId('recovery-renew')).toHaveTextContent('Replace it with another one.')
  })
})

describe('a profile that waits', () => {
  const waiting = (code: 'waiting_key' | 'waiting_seal' | 'no_key', name: string | null = 'Work') => [profile('work', name, { state: 'attention', problem: { code } })]

  it('for its keys: the letters are compared with one that has them, or the keys change from the ones here', async () => {
    const server = section({ computers: [HERE, OFFICE, TOWER], keys: NO_KEYS, profiles: waiting('waiting_key') }, { 'POST /computers/tower/compare': { computers: [HERE, OFFICE, { ...TOWER, compared: true }] }, 'POST /profiles/work/keys': { profiles: [profile('work', 'Work')] } })
    expect(screen.getByTestId('profile-problem-work')).toHaveTextContent('until you compare them, or change the keys from here.')
    expect(screen.queryByTestId('profile-compare-office')).toBeNull()
    click('profile-compare-tower')
    expect(await screen.findByTestId('compare-letters')).toHaveTextContent('Compare the letters with Tower')
    click('compare-letters-same')
    await waitFor(() => expect(screen.queryByTestId('compare-letters')).toBeNull())
    expect(server.calls).toEqual([{ method: 'POST', path: '/computers/tower/compare', body: { letters: 'KQXM-ABCD' } }])
    expect(screen.queryByTestId('profile-compare-tower')).toBeNull()
    click('profile-keys-work')
    expect(await screen.findByTestId('change-keys-dialog')).toHaveTextContent('Change the keys of Work?')
    click('change-keys-confirm')
    await waitFor(() => expect(info).toHaveBeenCalledWith('The keys of Work are new ones now.'))
    expect(asked(server)[1]).toBe('POST /profiles/work/keys')
  })

  it('and that this computer never opened: there is nothing here to change them from', () => {
    section({ computers: [HERE, TOWER], keys: NO_KEYS, profiles: waiting('no_key', null) })
    expect(screen.getByTestId('profile-compare-tower')).toBeInTheDocument()
    expect(screen.queryByTestId('profile-keys-work')).toBeNull()
  })

  it('for something written with earlier keys goes on without it only after asking', async () => {
    const server = section({ computers: [HERE, TOWER], keys: NO_KEYS, profiles: waiting('waiting_seal') }, { 'POST /profiles/work/go-on': { profiles: [profile('work', 'Work')] } })
    expect(screen.queryByTestId('profile-compare-tower')).toBeNull()
    click('profile-go-on-work')
    expect(await screen.findByTestId('go-on-dialog')).toHaveTextContent('If a computer that has it opens Specrails later, it arrives then.')
    expect(asked(server)).toEqual([])
    click('go-on-confirm')
    await waitFor(() => expect(screen.queryByTestId('profile-problem-work')).toBeNull())
    expect(asked(server)).toEqual(['POST /profiles/work/go-on'])
  })

  it('says what does not open, and puts back what this computer has of it', async () => {
    const server = section({ profiles: [profile('work', 'Work', { unopened: { count: 3, known: 2 } }), profile('home', 'Home', { unopened: { count: 1, known: 0 } })] }, { 'POST /profiles/work/write-over': { profiles: [profile('work', 'Work')] } })
    expect(screen.getByTestId('profile-unopened-work')).toHaveTextContent('3 things in the cloud do not open and are not used here. This computer has 2 of them as they were before.')
    expect(screen.getByTestId('profile-unopened-home')).toHaveTextContent('1 thing in the cloud does not open and is not used here. This computer never had any of it.')
    expect(screen.queryByTestId('profile-put-back-home')).toBeNull()
    click('profile-put-back-work')
    fireEvent.click(await screen.findByTestId('put-back-confirm'))
    await waitFor(() => expect(asked(server)).toEqual(['POST /profiles/work/write-over']))
    await waitFor(() => expect(screen.queryByTestId('profile-unopened-work')).toBeNull())
  })
})

describe('comparing letters', () => {
  const LOFT = computer('loft', 'Loft', { compare: 'PLMN-BVCX' }), enters = { session: 'waiting' as const, computers: [], recovery: { exists: true } }
  const enter = async () => { fireEvent.change(screen.getByTestId('recovery-use-code'), { target: { value: 'ABCD' } }); click('recovery-use'); return screen.findByTestId('compare-letters') }

  it('is offered with each of the others right after entering with the recovery code', async () => {
    const compared = (id: string, ...others: ComputerView[]) => ({ computers: [HERE, computer(id, id, { compared: true, compare: 'KQXM-ABCD' }), ...others] })
    const server = section(enters, { 'POST /recovery/use': { session: 'in', computers: [HERE, TOWER, LOFT, computer('p', 'Phone', { phone: true, compare: 'QQQQ' })] }, 'POST /computers/tower/compare': compared('tower', LOFT), 'POST /computers/loft/compare': compared('loft') })
    expect(await enter()).toHaveTextContent('Compare the letters with Tower')
    click('compare-letters-same')
    await waitFor(() => expect(screen.getByTestId('compare-letters')).toHaveTextContent('Compare the letters with Loft'))
    click('compare-letters-same')
    await waitFor(() => expect(screen.queryByTestId('compare-letters')).toBeNull())
    expect(asked(server)).toEqual(['POST /recovery/use', 'POST /computers/tower/compare', 'POST /computers/loft/compare'])
  })

  it('can wait, and is then in the menu of that computer', async () => {
    const server = section(enters, { 'POST /recovery/use': { session: 'in', computers: [HERE, TOWER, LOFT] } })
    fireEvent.click(within(await enter()).getByText('Not now'))
    await waitFor(() => expect(screen.queryByTestId('compare-letters')).toBeNull())
    // It does not come back by itself.
    act(() => cloudStore.apply({ ...server.view, computers: [HERE, LOFT, TOWER] }))
    expect(screen.queryByTestId('compare-letters')).toBeNull()
    await more('tower', 'compare')
    expect(await screen.findByTestId('compare-letters')).toHaveTextContent('KQXM-ABCD')
  })

  it('shows them also where they were compared already, for the other computer that asks for them', async () => {
    section({ computers: [HERE, OFFICE] })
    expect(screen.getByTestId('computer-office')).toHaveTextContent('Letters compared on this computer')
    await more('office', 'compare')
    expect(await screen.findByTestId('compare-letters')).toHaveTextContent('ZWVT-1234')
  })

  it('is not offered to who comes in any other way', () => {
    section({ computers: [HERE, TOWER] })
    expect(screen.queryByTestId('compare-letters')).toBeNull()
  })

  it('that are not the same trusts nobody, and says not to go on', async () => {
    section({ computers: [HERE, TOWER], untrusted: [{ id: 'tower', name: 'Tower', why: 'unknown' }] }, { 'POST /computers/tower/compare': { status: 409, error: 'letters_differ' } })
    expect(screen.getByTestId('untrusted-tower')).toHaveTextContent('nobody has compared its letters on this computer')
    click('untrusted-compare-tower')
    fireEvent.click(await screen.findByTestId('compare-letters-same'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('Do not go on'), expect.anything()))
    expect(screen.getByTestId('compare-letters')).toBeInTheDocument()
  })
})
