// The mark and the line of a mission that another computer has. In the mission itself: mission-elsewhere.test.tsx of missions.
import { act, cleanup, fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudView, fakeCloud } from '../../lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../lib/cloud-store'
import type { MissionPlace } from '../../lib/cloud-words'
import { MissionElsewhereMark, MissionElsewhereStrip } from '../MissionElsewhere'

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const NOW = Date.parse('2026-12-23T10:00:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const office: MissionPlace = { computerId: 'office', name: 'Office' }
/** The computers of the account, with when the other one was last seen. */
const cloud = (lastSeenAt: string, answer?: Parameters<typeof fakeCloud>[1]) => {
  const view = cloudView()
  return fakeCloud({ ...view, computers: view.computers.map((computer) => (computer.here ? computer : { ...computer, lastSeenAt })) }, answer)
}
function strip(place: MissionPlace, over: Partial<Parameters<typeof MissionElsewhereStrip>[0]> = {}) {
  const props = { missionId: 'm 1', place, onContinued: vi.fn(), onRefused: vi.fn(), ...over }
  return { ...props, ...render(<MissionElsewhereStrip {...props} />) }
}
const words = () => screen.getByTestId('mission-elsewhere-words').textContent
const goOn = async () => { await act(async () => { fireEvent.click(screen.getByTestId('continue-here')) }) }

beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true }) })
afterEach(() => { cleanup(); vi.useRealTimers(); cloudStore.reset(); vi.unstubAllGlobals() })

describe('the mark in a list', () => {
  it('is nothing for a mission that is here', () => {
    const { container } = render(<><MissionElsewhereMark place={undefined} /><MissionElsewhereMark place={null} /></>)
    expect(container.querySelector('[data-testid]')).toBeNull()
  })

  it('says which computer, also when its name is not known, and keeps the place of the lamp', () => {
    cloud(ago(0))
    render(<><MissionElsewhereMark place={office} /><MissionElsewhereMark place={{ ...office, name: '', workingSince: ago(3) }} /></>)
    const [still, working] = screen.getAllByTestId('mission-elsewhere')
    expect(still).toHaveAttribute('title', 'On Office')
    expect(still).toHaveTextContent('On Office')
    expect(working).toHaveAttribute('title', 'Working on another computer')
    expect(still!.querySelector('[data-run-state]')).toBeNull()
    expect(working!.querySelector('[data-run-state="working"]')).not.toBeNull()
    expect(still!.children).toHaveLength(working!.children.length)
  })

  it('is lit only while that computer is being seen, without waiting for anything to be said', async () => {
    cloud(ago(8))
    render(<><MissionElsewhereMark place={{ ...office, workingSince: ago(20) }} /><MissionElsewhereMark place={{ computerId: 'removed', name: '', workingSince: ago(20) }} /></>)
    const [there, removed] = screen.getAllByTestId('mission-elsewhere')
    expect(there).toHaveAttribute('title', 'Working on Office')
    expect([removed!.title, removed!.dataset.working, removed!.querySelector('[data-run-state]')]).toEqual(['On another computer', undefined, null])
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000) })
    expect([there!.title, there!.dataset.working, there!.querySelector('[data-run-state]')]).toEqual(['On Office', undefined, null])
  })
})

describe('the strip in the mission', () => {
  it('says for how long, as time passes, and only once to who listens', async () => {
    cloud(ago(0))
    strip({ ...office, workingSince: ago(0.5) })
    expect(words()).toBe('Working on Office')
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000) })
    expect(words()).toBe('On Office · 3 min')
    expect(screen.getByTestId('mission-elsewhere-words')).toHaveAttribute('title', 'Working on Office for 3 min')
    // A name of its own would be read again with every minute.
    expect(screen.getByRole('status')).toHaveAccessibleName('')
    expect(screen.getByRole('status').querySelector('[data-run-state="working"]')).not.toBeNull()
    expect(screen.getByRole('status').querySelector('.sr-only')).toHaveTextContent(/^Working on Office$/)
  })

  it.each([['has not been seen for a while', ago(60), 'office'], ['is not in the account any more', ago(0), 'removed']])('says no time and lights nothing when that computer %s', (_, seen, computerId) => {
    cloud(seen)
    strip({ computerId, name: 'Office', workingSince: ago(80) })
    expect(words()).toBe('On Office')
    expect(screen.getByRole('status')).toHaveTextContent(/^On OfficeOn Office$/)
    expect(screen.getByRole('status').querySelector('[data-run-state]')).toBeNull()
  })

  it('goes on at once when that computer has not been seen for a while', async () => {
    const server = cloud(ago(60))
    const { onContinued } = strip(office)
    expect(screen.getByTestId('mission-elsewhere-note')).toHaveTextContent('That computer was last seen about 1 hour ago.')
    await goOn()
    expect(screen.queryByTestId('continue-here-dialog')).toBeNull()
    expect(server.calls.map(({ method, path }) => [method, path])).toEqual([['POST', '/missions/m%201/continue']])
    expect(onContinued).toHaveBeenCalledTimes(1)
  })

  it('says that it is on its way here, and pressed again asks nothing', async () => {
    const server = cloud(ago(0))
    strip({ ...office, coming: true })
    expect(words()).toBe('Being brought to this computer')
    expect(screen.getByTestId('mission-elsewhere-note')).toHaveTextContent('It finishes by itself once there is a connection.')
    await goOn()
    expect(screen.queryByTestId('continue-here-dialog')).toBeNull()
    expect(server.calls).toHaveLength(1)
  })

  it('goes on at once when that computer is not in the account any more', async () => {
    cloud(ago(0))
    const { onContinued } = strip({ computerId: 'gone', name: '' })
    expect(words()).toBe('On another computer')
    await goOn()
    expect(onContinued).toHaveBeenCalledTimes(1)
  })

  it('put out of the account, says that nobody else will know before it goes on', async () => {
    const server = fakeCloud(cloudView({ session: 'out', account: null, signInError: 'signed_out', putOut: true, computers: [], profiles: [], projects: [] }), ({ method }) => (method === 'GET' ? { body: { comes: [] } } : undefined))
    const { onContinued } = strip(office)
    await goOn()
    expect([server.calls, onContinued.mock.calls]).toEqual([[], []])
    expect(screen.getByTestId('continue-here-dialog')).toHaveTextContent('This computer is not signed in to the cloud, so the other one will not find out.')
    expect(screen.getByTestId('continue-here-dialog')).not.toHaveTextContent('stops writing')
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here-confirm')) })
    expect([server.calls.map(({ method }) => method), onContinued.mock.calls.length]).toEqual([['POST'], 1])
  })

  it.each([['', undefined], [' and so does its whole chain (Chain K1 «First steps»)', { id: 'K1', name: 'First steps' }]])('of a computer that left says so, and nothing of what it would stop doing%s', async (_, chain) => {
    const gone = { computerId: 'tower', name: 'Tower', workingSince: ago(80) }
    const server = cloud(ago(0), ({ method }) => (method === 'GET' ? { body: { comes: [{ spec: 15, title: 'Slow checkout', ...(chain && { chain }) }] } } : undefined))
    strip(gone)
    expect(screen.queryByTestId('mission-elsewhere-note')).toBeNull()
    server.view = { ...server.view, left: ['tower'] }
    act(() => cloudStore.apply(server.view))
    expect(screen.getByTestId('mission-elsewhere-note')).toHaveTextContent(/^Tower is no longer one of your computers\. What it had not uploaded will not be here\.$/)
    await goOn()
    const dialog = screen.getByTestId('continue-here-dialog')
    expect(dialog).toHaveTextContent('Tower is no longer one of your computers. What it had not uploaded will not be here.')
    expect(screen.getByTestId('continue-here-comes')).toHaveTextContent(chain ? /^Spec #15 «Slow checkout» comes with it, and so does its whole chain \(Chain K1 «First steps»\)\.$/ : /^Spec #15 «Slow checkout» comes with it\.$/)
    expect(dialog).not.toHaveTextContent(/stops|finds out/)
  })

  it.each([
    ['it was seen a moment ago', ago(2), office, false], ['its agent is working', ago(2), { ...office, workingSince: ago(80) }, true],
    // Nobody can say that it goes on, so what is said is when that computer was last seen.
    ['its agent was working when it was last seen', ago(60), { ...office, workingSince: ago(80) }, false],
  ])('asks first when %s', async (_, seen, place, interrupts) => {
    const server = cloud(seen)
    const { onContinued } = strip(place)
    await goOn()
    const dialog = screen.getByTestId('continue-here-dialog')
    expect(dialog).toHaveTextContent('Continue this mission here?')
    expect(screen.queryByTestId('continue-here-comes')).toBeNull()
    expect(dialog).toHaveTextContent('Office stops writing in it as soon as it finds out.')
    expect(/interrupted/.test(dialog.textContent!)).toBe(interrupts)
    expect(/last seen about 1 hour ago/.test(dialog.textContent!)).toBe(seen === ago(60))
    expect(server.calls).toEqual([])
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here-confirm')) })
    expect(onContinued).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByTestId('continue-here-dialog')).toBeNull())
  })

  it.each([['Spec #15 «Slow checkout» comes with it, and Office stops building it.', undefined], ['Spec #15 «Slow checkout» comes with it, and so does its whole chain (Chain K1 «First steps»). Office stops building them.', { id: 'K1', name: 'First steps' }]])('names what is being built in it before the person says yes, also when that computer is not seen: %s', async (said, chain) => {
    const server = cloud(ago(60), ({ method }) => (method === 'GET' ? { body: { comes: [{ spec: 15, title: 'Slow checkout', ...(chain && { chain }) }] } } : undefined))
    const { onContinued } = strip(office)
    await goOn()
    expect(screen.getByTestId('continue-here-comes')).toHaveTextContent(said)
    expect(server.calls).toEqual([])
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here-confirm')) })
    expect(server.calls).toEqual([{ method: 'POST', path: '/missions/m%201/continue', body: { told: [{ spec: 15, ...(chain && { chain: 'K1' }) }] } }])
    expect(onContinued).toHaveBeenCalledTimes(1)
  })

  /** The server, that refuses while something comes that was not told, and answers with all of it. */
  const more = [{ spec: 15, title: 'Slow checkout' }, { spec: 16, title: 'Cart', chain: { id: 'K1', name: 'First steps' } }]
  const refusing = ({ body }: { body?: unknown }) => ((body as { told: unknown[] } | undefined)?.told.length === 2 ? undefined : { status: 409, body: { error: 'more_comes', details: ['Office'], comes: more } })
  const named = () => screen.getAllByTestId('continue-here-comes').map((one) => one.textContent)

  it('asks again with all of it when more comes than what was named, and only then goes on', async () => {
    const server = cloud(ago(60), (asked) => (asked.method === 'GET' ? { body: { comes: more.slice(0, 1) } } : refusing(asked)))
    const { onContinued } = strip(office)
    await goOn()
    expect(named()).toHaveLength(1)
    expect(screen.queryByTestId('continue-here-changed')).toBeNull()
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here-confirm')) })
    expect(onContinued).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(named()).toEqual(['Spec #15 «Slow checkout» comes with it, and Office stops building it.', 'Spec #16 «Cart» comes with it, and so does its whole chain (Chain K1 «First steps»). Office stops building them.'])
    expect(screen.getByRole('alert')).toHaveTextContent('What comes with it has changed. Check it before you continue.')
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here-confirm')) })
    expect(server.calls.map(({ body }) => body)).toEqual([{ told: [{ spec: 15 }] }, { told: [{ spec: 15 }, { spec: 16, chain: 'K1' }] }])
    expect(onContinued).toHaveBeenCalledTimes(1)
  })

  it.each([['nothing was known to come', office], ['it was on its way here', { computerId: 'home', name: 'Laptop', coming: true as const }]])('asks when %s and something does', async (_, place) => {
    const server = cloud(ago(60), (asked) => (asked.method === 'GET' ? undefined : refusing(asked)))
    const { onContinued } = strip(place)
    await goOn()
    const dialog = screen.getByTestId('continue-here-dialog')
    // The computer that has it, and never this one.
    expect(dialog).toHaveTextContent('Office stops writing in it as soon as it finds out.')
    expect(named()).toHaveLength(2)
    expect(screen.queryByTestId('continue-here-changed')).toBeNull()
    expect(server.calls).toMatchObject([{ body: { told: [] } }])
    await act(async () => { fireEvent.click(screen.getByTestId('continue-here-confirm')) })
    expect(onContinued).toHaveBeenCalledTimes(1)
  })

  it('leaves the focus on its button when the person says no', async () => {
    cloud(ago(2))
    strip(office)
    const button = screen.getByTestId('continue-here')
    act(() => { button.focus() })
    await act(async () => {
      fireEvent.click(button)
      // Disabled while it looks what comes, it loses the focus: a browser does it, and jsdom does not.
      button.blur()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByTestId('continue-here-dialog')).toBeNull())
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('asks once, however many times it is pressed', async () => {
    cloud(ago(60))
    let answer!: () => void
    const fetched = vi.fn((_url: string, init: RequestInit = {}) => (init.method === 'POST' ? new Promise<Response>((resolve) => { answer = () => resolve(new Response(JSON.stringify({ cloud: cloudView() }))) }) : Promise.resolve(new Response(JSON.stringify({ cloud: cloudView(), comes: [] })))))
    vi.stubGlobal('fetch', fetched)
    const { onContinued } = strip(office)
    await goOn()
    expect(screen.getByTestId('continue-here')).toBeDisabled()
    expect(screen.getByTestId('continue-here')).toHaveAttribute('aria-busy', 'true')
    await goOn()
    expect(fetched.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    await act(async () => { answer() })
    expect(onContinued).toHaveBeenCalledTimes(1)
  })

  it('tells who took it meanwhile, and hands on its name', async () => {
    cloud(ago(60), () => ({ status: 409, body: { error: 'mission-elsewhere', details: ['Laptop'] } }))
    const { onContinued, onRefused } = strip(office)
    await goOn()
    expect(onRefused).toHaveBeenCalledWith('Laptop')
    expect(onContinued).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Laptop has continued this mission in the meantime.', expect.objectContaining({ id: 'cloud:mission' }))
  })

  it('says that it needs a connection, and can be tried again', async () => {
    cloud(ago(60), () => ({ status: 503, body: { error: 'offline' } }))
    const { onContinued, onRefused } = strip(office)
    await goOn()
    expect(String(toast.error.mock.calls[0]![0])).toMatch(/connection/i)
    expect(onContinued).not.toHaveBeenCalled()
    expect(onRefused).not.toHaveBeenCalled()
    expect(screen.getByTestId('continue-here')).toBeEnabled()
  })

  it('says that it was lost, and that what was being written is kept', () => {
    cloud(ago(60))
    const { rerender, ...props } = strip(office, { lost: true })
    expect(screen.getByTestId('mission-elsewhere-note')).toHaveTextContent(/^Office has continued this mission\.$/)
    rerender(<MissionElsewhereStrip {...props} place={{ ...office, name: '' }} lost draftKept />)
    expect(screen.getByTestId('mission-elsewhere-note')).toHaveTextContent('That computer has continued this mission. What you were writing here is kept.')
  })
})
