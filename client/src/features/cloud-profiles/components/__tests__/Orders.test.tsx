// Settings ▸ Profiles: who this computer takes orders from, the letters of two computers that are in, and what was asked.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import { cloudStore } from '../../lib/cloud-store'
import type { CloudView, NoticesView } from '../../lib/types'
import { askableView, cloudView, fakeCloud, fakeOrders, orderView } from '../../lib/__tests__/cloud-fixtures'

vi.mock('../../../../lib/tauri-shell', () => ({ openExternalUrl: vi.fn(async () => true), isTauri: () => false }))
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects: [{ id: 'p1', name: 'Shop', path: '/code/shop' }], activeProjectId: 'p1', setActiveProjectId: vi.fn(), isLoading: false }) }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', async (original) => ({ ...await original<object>(), notifyError }))
import { ProfilesSection } from '../ProfilesSection'

const click = (id: string) => fireEvent.click(screen.getByTestId(id))
function section(view: CloudView, over: (asked: { method: string; path: string; body: unknown }) => { status?: number; body: Record<string, unknown> } | undefined = () => undefined) {
  const orders = fakeOrders(view), server = fakeCloud(view, (asked) => over(asked) ?? orders.answer(asked) ?? { body: { cloud: orders.view } })
  render(<ProfilesSection />)
  return { orders, server }
}
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('who this computer takes orders from', () => {
  it('with a cloud that does not carry them yet, says so and offers nothing', () => {
    section(cloudView())
    expect(screen.getByTestId('cloud-orders')).toHaveTextContent('The cloud does not carry orders between computers yet.')
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByTestId('orders-history')).toBeNull()
  })
  it('nobody to begin with; one whose letters were compared takes one yes, which says what it allows', async () => {
    const { server, orders } = section(askableView())
    const accept = screen.getByRole('switch', { name: 'Accept orders from Office' })
    expect(accept).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(accept)
    const dialog = await screen.findByTestId('accept-orders-dialog')
    for (const words of ['build, schedule, stop, answer, deliver and discard Specs on this computer', 'accepts here the commands of the project', 'No order can merge']) expect(dialog).toHaveTextContent(words)
    expect(server.calls).toEqual([])
    fireEvent.click(within(dialog).getByText('Cancel'))
    expect(server.calls).toEqual([])
    fireEvent.click(accept)
    orders.view = askableView({ orders: { ready: true, from: ['office'], sent: [] } })
    click('accept-orders-confirm')
    await waitFor(() => expect(screen.getByTestId('accept-office')).toHaveAttribute('aria-checked', 'true'))
    expect(server.calls).toEqual([{ method: 'PUT', path: '/computers/office/orders', body: { accept: true } }])
    // To take it back is one press.
    orders.view = askableView()
    click('accept-office')
    await waitFor(() => expect(server.calls[1]).toEqual({ method: 'PUT', path: '/computers/office/orders', body: { accept: false } }))
  })
  it('one that nobody compared shows both letters first, and accepts nothing by comparing them', async () => {
    const { server, orders } = section(askableView({}, { compared: undefined, compare: 'QRST-7788' }))
    expect(screen.getByTestId('accepts-office')).toHaveTextContent('First compare the letters of both.')
    click('accept-office')
    const letters = await screen.findByTestId('compare-letters')
    expect(within(letters).getByText('Letters: Q R S T - 7 7 8 8')).toBeInTheDocument()
    expect(letters).toHaveTextContent('neither accepts orders from the other')
    expect(letters).toHaveTextContent('Remove Office from your account')
    expect(screen.getByTestId('compare-letters-same')).not.toHaveFocus()
    orders.view = askableView()
    click('compare-letters-same')
    expect(await screen.findByTestId('accept-orders-dialog')).toBeInTheDocument()
    expect(server.calls).toEqual([{ method: 'POST', path: '/computers/office/compare', body: { letters: 'QRST-7788' } }])
    expect(screen.getByTestId('accept-office')).toHaveAttribute('aria-checked', 'false')
  })
  it('letters that are not the ones it shows stop there', async () => {
    section(askableView({}, { compared: undefined, compare: 'QRST-7788' }), ({ path }) => (path.endsWith('/compare') ? { status: 409, body: { error: 'letters_differ', detail: '' } } : undefined))
    click('accept-office')
    fireEvent.click(await screen.findByTestId('compare-letters-same'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('someone could be getting in the middle'), expect.anything()))
    expect(screen.queryByTestId('accept-orders-dialog')).toBeNull()
  })
  it('what is on can be turned off when the cloud stops carrying them, and nothing else can be turned on', () => {
    const third = { ...askableView().computers[1]!, id: 'mini', name: 'Mini' }, view = askableView({ orders: { ready: false, from: ['office'], sent: [] } })
    section({ ...view, computers: [...view.computers, third] })
    expect(screen.getByTestId('accept-office')).toBeEnabled()
    expect(screen.queryByTestId('accept-mini')).toBeNull()
  })
  it('a phone is one more, named as what it is, and its launches accept no commands here', async () => {
    const view = askableView(), phone = { ...view.computers[1]!, id: 'phone', name: 'My phone', phone: true as const }, { server } = section({ ...view, computers: [...view.computers, phone] })
    expect(within(screen.getByTestId('accepts-phone')).getByRole('img', { name: 'Phone' })).toBeInTheDocument()
    expect(within(screen.getByTestId('accepts-office')).queryByRole('img')).toBeNull()
    click('accept-phone')
    const dialog = await screen.findByTestId('accept-orders-dialog')
    expect(dialog).toHaveTextContent('only runs the commands of the project that are already accepted on this computer')
    expect(dialog).not.toHaveTextContent('that you had accepted there')
    click('accept-orders-confirm')
    await waitFor(() => expect(server.calls).toEqual([{ method: 'PUT', path: '/computers/phone/orders', body: { accept: true } }]))
  })
  it('the letters of a computer are compared from its own row too', async () => {
    section(askableView({}, { compared: undefined, compare: 'QRST-7788' }))
    click('computer-more-office')
    fireEvent.click(await screen.findByTestId('computer-compare-office'))
    expect(await screen.findByTestId('compare-letters')).toBeInTheDocument()
    cleanup()
    section(askableView())
    expect(screen.getByTestId('computer-office')).toHaveTextContent('Letters compared on this computer')
    click('computer-more-office')
    await screen.findByTestId('computer-rename-office')
    expect(screen.queryByTestId('computer-compare-office')).toBeNull()
  })
})

describe('which phones this computer tells things', () => {
  const NOTICES: NoticesView = { on: true, sends: true }
  const withPhone = (notices?: NoticesView, over: Partial<CloudView> = {}): CloudView => {
    const view = askableView(over)
    return { ...view, computers: [...view.computers, { ...view.computers[1]!, id: 'phone', name: 'My phone', phone: true, ...(notices ? { notices } : {}) }] }
  }
  const row = () => screen.getByTestId('notices-of-phone')
  it('shows nothing of it with a cloud that never offered them, nor for a computer', () => {
    section(withPhone())
    expect(within(screen.getByTestId('computer-phone')).queryByRole('switch')).toBeNull()
    cleanup()
    section(withPhone(NOTICES))
    expect(within(screen.getByTestId('cloud-computers')).queryByRole('switch')).toBeNull()
    expect(within(screen.getByTestId('computer-phone')).getAllByRole('switch')).toHaveLength(1)
  })
  it('is with the phone, among "Your phones", and not in the card that speaks of what this computer is asked for', () => {
    section(withPhone(NOTICES))
    expect(within(screen.getByTestId('cloud-phones')).getByText('Your phones')).toBeInTheDocument()
    expect(within(screen.getByTestId('cloud-phones')).getByRole('switch', { name: 'Send notices to this phone My phone' })).toBeEnabled()
    expect(within(screen.getByTestId('cloud-orders')).getAllByRole('switch').map((one) => one.getAttribute('aria-label'))).toEqual(['Accept orders from Office', 'Accept orders from My phone'])
  })
  it('turns them off and on with one press, says what the phone hears, and leaves its orders alone', async () => {
    const { server, orders } = section(withPhone(NOTICES)), send = screen.getByRole('switch', { name: 'Send notices to this phone My phone' })
    expect(send).toHaveAttribute('aria-checked', 'true')
    expect(send).toHaveAccessibleDescription(/when an agent waits for you, when one answers what you wrote from that phone.*muted here/)
    orders.view = withPhone({ on: true, sends: false })
    fireEvent.click(send)
    await waitFor(() => expect(send).toHaveAttribute('aria-checked', 'false'))
    expect(send).toHaveAccessibleDescription('With Companion closed, this computer tells it nothing.')
    expect(screen.queryByTestId('notice-test-phone')).toBeNull()
    expect(screen.getByTestId('accept-phone')).toHaveAttribute('aria-checked', 'false')
    orders.view = withPhone(NOTICES)
    fireEvent.click(send)
    await waitFor(() => expect(send).toHaveAttribute('aria-checked', 'true'))
    expect(server.calls).toEqual([false, true].map((on) => ({ method: 'PUT', path: '/computers/phone/notices', body: { send: on } })))
  })
  it('says that a phone has them off and where they are turned on, and offers no test nor what went before', () => {
    section(withPhone({ on: false, sends: true, last: { at: new Date().toISOString(), how: 'taken', test: false } }))
    expect(row()).toHaveTextContent('They are turned on in Companion, on the phone: Settings > Cloud > Notices.')
    expect(row()).not.toHaveTextContent('The last one was sent')
    expect(screen.queryByTestId('notice-test-phone')).toBeNull()
    expect(screen.getByTestId('notices-phone')).toBeEnabled()
  })
  it('sends one when it is asked for, and how it went is on screen and read aloud', async () => {
    const at = new Date().toISOString()
    const { server, orders } = section(withPhone({ ...NOTICES, last: { at, how: 'taken', test: false } }), ({ path }) => (path.endsWith('/test') ? { body: { how: 'no_pass', cloud: orders.view } } : undefined))
    expect(screen.getByTestId('notice-last-phone')).toHaveTextContent('The last one was sent less than a minute ago.')
    expect(within(row()).getByRole('status')).toBeEmptyDOMElement()
    orders.view = withPhone({ ...NOTICES, last: { at, how: 'no_pass', test: true } })
    const test = screen.getByRole('button', { name: 'Send a test' })
    expect(test).toHaveAccessibleDescription('My phone')
    fireEvent.click(test)
    await waitFor(() => expect(within(row()).getByRole('status')).toHaveTextContent('Opening Companion on it renews it.'))
    expect(screen.getByTestId('notice-last-phone')).toHaveTextContent('the phone had left no permission for that day')
    expect(server.calls).toEqual([{ method: 'POST', path: '/computers/phone/notices/test', body: {} }])
  })
  it('a phone that turned them off meanwhile is told in words that say what to do', async () => {
    section(withPhone(NOTICES), ({ path }) => (path.endsWith('/test') ? { status: 409, body: { error: 'notices_off', detail: '' } } : undefined))
    click('notice-test-phone')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('On the phone they are turned on in Companion'), expect.anything()))
    expect(within(row()).getByRole('status')).toBeEmptyDOMElement()
  })
  it('one that is asked for right after another is told so, and not that too much was asked of the cloud: nothing was', async () => {
    section(withPhone(NOTICES), ({ path }) => (path.endsWith('/test') ? { status: 429, body: { error: 'slow_down', detail: '' } } : undefined))
    click('notice-test-phone')
    await waitFor(() => expect(notifyError.mock.calls).toEqual([['Too many attempts in a short time. Try again in a moment.', expect.anything()]]))
    expect(within(row()).getByRole('status')).toBeEmptyDOMElement()
  })
  it('is there with a cloud that carries notices and no orders', () => {
    section(withPhone(NOTICES, { orders: { ready: false, from: [], sent: [] } }))
    expect(screen.getByTestId('notices-phone')).toBeEnabled()
    expect(within(screen.getByTestId('cloud-orders')).queryByRole('switch')).toBeNull()
  })
})

describe('what was asked between the computers', () => {
  it('says who, what, when and how it ended, in both directions, and takes back what waits', async () => {
    const { orders } = section(askableView({ orders: { ready: true, from: [], sent: [orderView(), orderView({ id: 'o2', direction: 'in', kind: 'mission.send', item: 'mission/m1', state: 'refused', code: 'not_accepted' })] } }))
    const [out, come] = await screen.findAllByTestId('orders-history-row')
    expect(out).toHaveTextContent('Stop Spec #7 “Export”')
    expect(out).toHaveTextContent('To Office · Shop · ')
    expect(come).toHaveTextContent('From Office')
    expect(come).toHaveTextContent('That is turned on there')
    expect(within(come!).queryByRole('button')).toBeNull()
    fireEvent.click(within(out!).getByRole('button', { name: 'Cancel: Stop Spec #7 “Export”' }))
    await waitFor(() => expect(screen.getAllByTestId('orders-history-row')[0]).toHaveTextContent('Cancelled'))
    expect(orders.cancelled).toEqual(['o1'])
  })
  it('says each Spec that would come with the one that was asked for', async () => {
    const chain = { id: 'K1', name: 'Shop' }, comes = [{ spec: 7, title: 'Export', chain }, { spec: 8, title: 'Import', chain }]
    section(askableView({ orders: { ready: true, from: [], sent: [orderView({ kind: 'spec.start', state: 'refused', code: 'more_comes', comes })] } }))
    expect(await screen.findByTestId('orders-history-row')).toHaveTextContent('It comes with its whole chain (Chain K1 “Shop”): Spec #7 “Export”, Spec #8 “Import”. Launch the chain instead.')
  })
  it('is empty at first, and older ones come by pages without repeating any', async () => {
    const { orders } = section(askableView())
    expect(await screen.findByText('Nothing has been asked yet.')).toBeInTheDocument()
    orders.older = [[orderView({ id: 'old', title: 'Old' })]]
    act(() => orders.show({ orders: { ready: true, from: [], sent: [orderView({ id: 'new', title: 'New' })] } }))
    fireEvent.click(await screen.findByTestId('orders-history-more'))
    await waitFor(() => expect(screen.getAllByTestId('orders-history-row').map((row) => row.textContent)).toEqual([expect.stringContaining('New'), expect.stringContaining('Old')]))
    expect(screen.queryByTestId('orders-history-more')).toBeNull()
    act(() => orders.settle({ state: 'done' }))
    await waitFor(() => expect(screen.getAllByTestId('orders-history-row')[0]).toHaveTextContent('Done'))
    expect(screen.getAllByTestId('orders-history-row')).toHaveLength(2)
  })
  it('what another computer had done here is told among what changed, with who asked', () => {
    section(askableView({ recent: [{ code: 'order', at: new Date().toISOString(), projectId: 'p1', computer: 'Office', kind: 'spec.stop', about: 'spec/7', title: 'Export' }] }))
    expect(screen.getByTestId('cloud-notice')).toHaveTextContent('Asked from Office: Stop Spec #7 “Export”.')
  })
  it('names a phone as it is called, which already says what it is', () => {
    section(askableView({ recent: [{ code: 'order', at: new Date().toISOString(), projectId: 'p1', phone: true, computer: 'Android phone', kind: 'spec.stop', about: 'spec/7', title: 'Export' }] }))
    expect(screen.getByTestId('cloud-notice')).toHaveTextContent('Asked from Android phone: Stop Spec #7 “Export”.')
  })
})
