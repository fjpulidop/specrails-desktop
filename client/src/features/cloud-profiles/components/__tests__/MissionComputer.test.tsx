// On which of the person's computers a mission is: how it is chosen, and what they are told of how it went.
import { act, cleanup, fireEvent, render, screen } from '../../../../test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askableView, fakeCloud, OFFICE, orderView } from '../../lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../lib/cloud-store'
import type { ComputerView } from '../../lib/types'
import { MissionComputerSelector, MoveMissionSelector, useMissionComputers } from '../MissionComputer'

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const there = (over: Partial<NonNullable<ComputerView['there']>> = {}): Partial<ComputerView> => ({ there: { ...OFFICE.there!, calls: true, ...over } })
const pick = async (id: string) => { fireEvent.click(screen.getByTestId('mission-computer')); await act(async () => { fireEvent.click(screen.getByTestId(`mission-computer-${id}`)) }) }
function Choice({ projectId, onChoose }: { projectId: string | null; onChoose: (id: string | null) => void }) {
  return <MissionComputerSelector computers={useMissionComputers(projectId)} chosen={null} onChoose={(one) => onChoose(one?.id ?? null)} />
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => { cleanup(); cloudStore.reset(); vi.unstubAllGlobals() })

describe('choosing the computer', () => {
  it('is there only for a project of the cloud, with another computer', () => {
    fakeCloud(askableView({}, there()))
    const { rerender } = render(<Choice projectId="p1" onChoose={vi.fn()} />)
    expect(screen.getByTestId('mission-computer')).toHaveTextContent('This computer')
    rerender(<Choice projectId="only here" onChoose={vi.fn()} />)
    expect(screen.queryByTestId('mission-computer')).toBeNull()
    act(() => cloudStore.apply(askableView({ session: 'out' }, there())))
    rerender(<Choice projectId="p1" onChoose={vi.fn()} />)
    expect(screen.queryByTestId('mission-computer')).toBeNull()
  })
  it('gives the one that is chosen, and says why one cannot be', async () => {
    fakeCloud(askableView({}, there()))
    const onChoose = vi.fn()
    render(<Choice projectId="p1" onChoose={onChoose} />)
    await pick('office')
    expect(onChoose).toHaveBeenCalledWith('office')
    act(() => cloudStore.apply(askableView()))
    await pick('office')
    expect(screen.getByTestId('mission-computer-office')).toHaveTextContent('older version')
    expect(onChoose).toHaveBeenCalledTimes(1)
  })
})

describe('sending a mission to another computer', () => {
  it('sends it at once, and says that it is there', async () => {
    const server = fakeCloud(askableView({}, there()), () => ({ body: { order: orderView({ state: 'done' }) } }))
    render(<MoveMissionSelector missionId="m 1" projectId="p1" />)
    await pick('office')
    expect(server.calls).toEqual([{ method: 'POST', path: '/missions/m%201/send-to', body: { to: 'office', projectId: 'p1' } }])
    expect(toast.success).toHaveBeenCalledWith('The mission is on Office now.')
  })
  it('asks only what that computer asks, with the yes that it gave', async () => {
    const server = fakeCloud(askableView({}, there()), ({ body }) => ({ body: { order: orderView({ state: 'done' }), ...((body as { confirm?: string })?.confirm ? {} : { asks: { confirm: 't1', effect: 'Its agent stops.' } }) } }))
    render(<MoveMissionSelector missionId="m1" projectId="p1" />)
    await pick('office')
    expect(screen.getByTestId('move-mission-dialog')).toHaveTextContent('Its agent stops.')
    await act(async () => { fireEvent.click(screen.getByTestId('move-mission-confirm')) })
    expect(server.calls.at(-1)!.body).toEqual({ to: 'office', projectId: 'p1', confirm: 't1' })
    expect(toast.success).toHaveBeenCalled()
  })
  it.each([['did not answer', { order: orderView({ state: 'expired' }) }, 'Office: Office was not there'], ['refused', { order: orderView({ state: 'done' }), said: 'No agent there' }, 'Office: No agent there']])('says when that computer %s', async (_what, body, words) => {
    fakeCloud(askableView({}, there()), () => ({ body }))
    render(<MoveMissionSelector missionId="m1" projectId="p1" />)
    await pick('office')
    expect(toast.error.mock.calls[0]![0]).toBe(words)
    expect(toast.success).not.toHaveBeenCalled()
  })
})
