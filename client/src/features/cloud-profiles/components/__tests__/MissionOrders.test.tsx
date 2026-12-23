// What is asked from here in a mission that another computer has. The strip above it: MissionElsewhere.test.tsx.
import { act, cleanup, fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askableView, fakeCloud, fakeOrders, orderView } from '../../lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../lib/cloud-store'
import type { MissionPlace } from '../../lib/cloud-words'
import type { CloudView } from '../../lib/types'
import { MessageSentFrom } from '../MissionElsewhere'
import { MissionOrders } from '../MissionOrders'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', async (original) => ({ ...await original<object>(), notifyError }))
const office: MissionPlace = { computerId: 'office', name: 'Office' }
function mission(view: CloudView = askableView(), over: Partial<Parameters<typeof MissionOrders>[0]> = {}) {
  const orders = fakeOrders(view)
  fakeCloud(view, (asked) => orders.answer(asked) ?? undefined)
  const props = { missionId: 'm1', projectId: 'p1', place: office, lastSaid: 'm9', ...over }
  return { orders, props, ...render(<MissionOrders {...props} />) }
}
const text = () => screen.getByTestId<HTMLTextAreaElement>('mission-order-text')
const write = (value: string) => fireEvent.change(text(), { target: { value } })
const enter = (over: object = {}) => fireEvent.keyDown(text(), { key: 'Enter', ...over })
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('a mission that another computer has', () => {
  it('is asked nothing with a cloud that does not carry orders, nor in a project that is in no profile', () => {
    for (const [view, over] of [[askableView({ orders: { ready: false, from: [], sent: [] } }), {}], [askableView(), { projectId: 'p2' }], [askableView(), { place: { computerId: '', name: 'Office' } }]] as const) {
      const { container } = mission(view, over)
      expect(container.querySelector('[data-testid]')).toBeNull()
      cleanup()
    }
  })
  it('says how to allow it while that computer does not', () => {
    mission(askableView({}, { there: { app: '5', accepts: false, projects: ['shop'] } }))
    expect(screen.getByTestId('mission-orders-why')).toHaveTextContent('accept on Office the orders of this computer, in Settings > Profiles')
    cleanup()
    mission(askableView({}, { compared: undefined }))
    expect(screen.getByTestId('mission-orders-why')).toHaveTextContent('Office: First compare the letters')
    expect(screen.queryByTestId('mission-order-text')).toBeNull()
  })
  it('takes a message to it with the last thing that was said, and says that it waits for that computer', async () => {
    const { orders } = mission()
    const send = screen.getByTestId('mission-order-send')
    expect(send).toBeDisabled()
    write('  Go on.\nWith both. ')
    await waitFor(() => expect(send).toBeEnabled())
    enter({ shiftKey: true })
    expect(orders.sent).toEqual([])
    enter()
    await waitFor(() => expect(text()).toHaveValue(''))
    expect(orders.sent).toEqual([{ to: 'office', projectId: 'p1', item: 'mission/m1', kind: 'mission.send', seen: 'm9', text: 'Go on.\nWith both.' }])
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Office, until')
    act(() => orders.settle({ state: 'done' }))
    expect(screen.getByRole('status')).toHaveTextContent('Done')
  })
  it('keeps what was written when it is refused, and when the person goes to another mission and back', async () => {
    const { orders, props } = mission()
    orders.refusal = { status: 409, body: { error: 'too_many_orders', detail: '' } }
    write('Go on.')
    await waitFor(() => expect(screen.getByTestId('mission-order-send')).toBeEnabled())
    fireEvent.click(screen.getByTestId('mission-order-send'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('Too many things are already waiting for that computer'), expect.anything()))
    expect(text()).toHaveValue('Go on.')
    cleanup()
    render(<MissionOrders {...props} missionId="m2" />)
    expect(text()).toHaveValue('')
    cleanup()
    render(<MissionOrders {...props} />)
    expect(text()).toHaveValue('Go on.')
    write('')
  })
  it('gives back what was written when that computer did not get it, before what was written since, also after going to another mission', async () => {
    const { orders, props } = mission(), send = async (value: string) => {
      write(value)
      await waitFor(() => expect(screen.getByTestId('mission-order-send')).toBeEnabled())
      enter()
      await waitFor(() => expect(text()).toHaveValue(''))
    }
    await send('Go on.')
    act(() => orders.settle({ state: 'done' }))
    expect(text()).toHaveValue('')
    await send('With both.')
    write('And one more thing.')
    act(() => orders.settle({ state: 'refused', code: 'too_many' }))
    await waitFor(() => expect(text()).toHaveValue('With both.\n\nAnd one more thing.'))
    // One that ended while nobody was looking, longer ago than what the view keeps.
    await send('And one more thing.')
    cleanup()
    orders.ended = [orderView({ ...orders.view.orders.sent[0]!, state: 'expired' })]
    act(() => orders.show({ orders: { ...orders.view.orders, sent: [] } }))
    render(<MissionOrders {...props} missionId="m2" />)
    await act(async () => undefined)
    expect(text()).toHaveValue('')
    cleanup()
    render(<MissionOrders {...props} />)
    await waitFor(() => expect(text()).toHaveValue('And one more thing.'))
    // It is given back once.
    write('')
    cleanup()
    render(<MissionOrders {...props} />)
    await act(async () => undefined)
    expect(text()).toHaveValue('')
  })
  it('does not cut a text that is too long: it says so and does not send it', async () => {
    const { orders } = mission()
    write('a'.repeat(20_001))
    await act(async () => undefined)
    expect(text().value).toHaveLength(20_001)
    expect(screen.getByRole('alert')).toHaveTextContent('20001 / 20000')
    enter()
    expect(orders.sent).toEqual([])
    write('')
  })
  it('answers what its agent asks with what was seen, once', async () => {
    const view = askableView(), orders = fakeOrders(view)
    orders.asks = { last: 'm9', asks: [{ card: 'm9:options:0', options: ['The first one', 'The second one'], seen: 'S1' }, { card: 'm9:workspace-plan:0', options: [], dismiss: true, seen: 'S2' }] }
    fakeCloud(view, (asked) => orders.answer(asked) ?? undefined)
    render(<MissionOrders missionId="m1" projectId="p1" place={office} />)
    fireEvent.click(await screen.findByRole('button', { name: 'The second one' }))
    await waitFor(() => expect(orders.sent).toEqual([{ to: 'office', projectId: 'p1', item: 'mission/m1', kind: 'mission.card', card: 'm9:options:0', seen: 'S1', answer: 1 }]))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Waiting for Office'))
    expect(screen.getByRole('button', { name: 'The first one' })).toBeDisabled()
    act(() => orders.settle({ state: 'refused', code: 'changed' }))
    fireEvent.click(screen.getByRole('button', { name: 'None of these' }))
    await waitFor(() => expect(orders.sent[1]).toMatchObject({ card: 'm9:workspace-plan:0', answer: 'dismiss', seen: 'S2' }))
  })
  it('interrupts its agent only while it is known to be working', async () => {
    const { orders, props, rerender } = mission()
    expect(screen.queryByTestId('mission-order-stop')).toBeNull()
    rerender(<MissionOrders {...props} place={{ ...office, workingSince: new Date().toISOString() }} />)
    fireEvent.click(screen.getByTestId('mission-order-stop'))
    await waitFor(() => expect(orders.sent).toEqual([{ to: 'office', projectId: 'p1', item: 'mission/m1', kind: 'mission.stop' }]))
    await waitFor(() => expect(screen.getByTestId('mission-order-stop')).toBeDisabled())
  })
  it('a message that came as an order says where it was written, also from one whose name is not known', () => {
    fakeOrders(askableView())
    render(<><MessageSentFrom computerId="office" /><MessageSentFrom computerId="gone" /></>)
    expect(screen.getAllByTestId('message-sent-from').map((one) => one.textContent)).toEqual(['Sent from Office', 'Sent from another computer'])
  })
})
