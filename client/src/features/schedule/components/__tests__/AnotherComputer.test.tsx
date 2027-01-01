// What is scheduled on another computer of the person: looked at, changed and given an hour from this one.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { askableView, OFFICE } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import type { ComputerView } from '../../../cloud-profiles/lib/types'
import { chosenPlace } from '../../hooks/usePlace'
import { HERE, placeOf } from '../../lib/places'
import type { Choices, GroupView, ItemView, Outcome, ScheduleView, SpecView } from '../../lib/view'
import SchedulePage from '../../pages/SchedulePage'
import { ScheduleFenceCard } from '../ScheduleFenceCard'
import { useWhen, WhenChoice } from '../WhenChoice'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }) }))
vi.mock('../../../../lib/notify-error', () => ({ notifyError: vi.fn() }))

const HOUR = 3_600_000, NONE = { needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 0, mergeable: 0, stopped: 0, behind: 0, missed: 0 }
const iso = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString()
const spec = (id: number, more: Partial<SpecView> = {}): SpecView => ({ id, title: `Title ${id}`, mission: null, standing: 'saved', criteria: { proven: 0, total: 2 }, workedMs: 0, spentUsd: null, ...more })
const item = (id: number, more: Partial<ItemView> = {}): ItemView => ({ id: `i${id}`, project: { id: 'p1', name: 'Shop' }, what: { spec: id }, title: `Title ${id}`, state: 'waiting', lacks: [], lookedAt: iso(0), agent: 'Claude', specs: [spec(id)], ...more })
const group = (items: ItemView[], more: Partial<GroupView> = {}): GroupView => ({ id: 'g1', startsAt: iso(2), endsAt: iso(9), timeZone: 'Europe/Madrid', spendUsd: null, keepFree: 20, planSpent: [], awakeFrom: iso(2), createdBy: 'app', moment: 'ahead', night: null, counts: { ...NONE, ready: items.length }, spentUsd: 0, endedAt: null, hold: null, items, ...more })
const schedule = (groups: GroupView[] = []): ScheduleView => ({ at: iso(0), timeZone: 'Europe/Madrid', places: { running: 0, most: 2 }, awake: 'plugged', groups, byHand: [], last: null, quiet: null, tell: [] })
const choices = (...ids: number[]): Choices => ({ projects: [{ id: 'p1', name: 'Shop', items: ids.map((id) => ({ what: { spec: id }, title: `Title ${id}`, count: 1, criteria: 2, lacks: [], agent: 'Claude', minutes: 240 })) }], notYet: [], estimate: null, silent: [], dailyLimit: false, plans: [], paid: [] })
const outcome = (...ids: number[]): Outcome => ({ groupId: null, startsAt: iso(2), endsAt: iso(9), timeZone: 'Europe/Madrid', spendUsd: null, keepFree: 20, goes: ids.map((id) => ({ projectId: 'p1', project: 'Shop', what: { spec: id }, title: `Title ${id}`, count: 1, agent: 'Claude', lacks: [] })), already: [], not: [], others: 0, running: 0, letsMore: true, seen: 's1' })

let asked: string[], bodies: unknown[], here: ScheduleView, there: ScheduleView, no: { status: number; code: string } | null, plan: () => { status?: number; body: object }
/** Another computer each time: what was read of one is kept for as long as the window is open. */
let id = 'office', name = 'Office', turn = 0
const office = () => placeOf({ id, name })
function signIn(said: Partial<NonNullable<ComputerView['there']>> = {}): void { cloudStore.reset(); cloudStore.apply(askableView({}, { id, name, there: { ...OFFICE.there!, calls: true, ...said } })) }
beforeEach(() => {
  asked = []; bodies = []; here = schedule(); there = schedule(); no = null; id = `office-${++turn}`; name = `Office ${turn}`; chosenPlace.choose(null)
  plan = () => ({ body: {} })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, ''), method = init.method ?? 'GET', at = `/api/cloud/computers/${id}/schedule`, json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    if (init.body) bodies.push(JSON.parse(String(init.body)))
    if (path.includes('/schedule-plan/')) { asked.push(`plan ${path.split('/').at(-1)}`); const { status, body } = plan(); return json(body, status) }
    if (path.startsWith(at)) {
      const rest = path.slice(at.length); asked.push(`there ${method} ${rest}`)
      if (no) return json({ code: no.code, error: no.code }, no.status)
      return json(rest === '' ? { answer: there } : rest === '/choices' ? { answer: choices(41, 43) } : { answer: outcome(41), view: there })
    }
    if (path.startsWith('/api/schedule')) { const rest = path.slice('/api/schedule'.length); asked.push(`here ${method} ${rest}`); return json(rest === '' ? here : rest === '/choices' ? choices(47) : outcome(47)) }
    return json({})
  }))
})
afterEach(() => { cleanup(); cloudStore.reset(); vi.useRealTimers(); vi.unstubAllGlobals() })

const open = async (): Promise<void> => { await act(async () => { render(<SchedulePage />) }); await act(() => HERE.store.refresh()) }
const pick = async (within_: ParentNode = document): Promise<void> => {
  fireEvent.click(within_.querySelector('[data-testid="mission-computer"]')!)
  await act(async () => { fireEvent.click(screen.getByTestId(`mission-computer-${id}`)) })
}

describe('the page', () => {
  it('has nothing to choose with only this computer, and says why one cannot be chosen', async () => {
    await open()
    expect(screen.queryByTestId('mission-computer')).toBeNull()
    act(() => signIn({ projects: [] }))
    fireEvent.click(screen.getByTestId('mission-computer'))
    expect(screen.getByTestId(`mission-computer-${id}`)).toHaveAttribute('aria-disabled', 'true')
    expect(asked.filter((one) => one.startsWith('there'))).toEqual([])
  })

  it('shows how the other one is, and what is changed is changed there with a single call', async () => {
    here = schedule([group([item(47)])]); there = schedule([group([item(41), item(43)])]); signIn()
    await open()
    expect(screen.getByText('Title 47')).toBeInTheDocument()
    await pick()
    expect(await screen.findByText('Title 41')).toBeInTheDocument(); expect(screen.queryByText('Title 47')).toBeNull()
    asked = []; there = schedule([group([item(43)])])
    const row = screen.getAllByTestId('schedule-item')[0]!
    fireEvent.click(within(row).getAllByRole('button').at(-1)!)
    await act(async () => { fireEvent.click(await screen.findByRole('menuitem', { name: /^Remove/ })) })
    await waitFor(() => expect(asked).toContain('there POST /items/remove'))
    expect(asked.filter((one) => one === 'there GET ')).toEqual([]); expect(screen.queryByText('Title 41')).toBeNull()
    // And put back there too.
    const { action } = vi.mocked(toast.success).mock.lastCall![1] as unknown as { action: { onClick: () => void } }
    there = schedule([group([item(41), item(43)])])
    await act(async () => { action.onClick() })
    expect(await screen.findByText('Title 41')).toBeInTheDocument(); expect(asked).toContain('there POST /items/restore')
  })

  it('says that it did not answer, and asks again when it is told to', async () => {
    no = { status: 409, code: 'there-off' }; signIn()
    await open(); await pick()
    expect(await screen.findByText(`${name} did not answer. It has to be on, with Specrails open.`)).toBeInTheDocument()
    no = null; there = schedule([group([item(41)])])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try again|retry/i })) })
    expect(await screen.findByText('Title 41')).toBeInTheDocument()
  })

  it('asks again by itself how what was just given its hour went, and not for ever', async () => {
    there = schedule([group([item(41, { lookedAt: null })])]); signIn()
    await open(); await pick(); await screen.findByText('Title 41')
    vi.useFakeTimers(); asked = []
    // Whoever looks again begins with the clock that there is.
    await act(async () => { chosenPlace.choose(null) }); await act(async () => { chosenPlace.choose(id) })
    for (let turn_ = 0; turn_ < 8; turn_++) await act(async () => { await vi.advanceTimersByTimeAsync(4_100) })
    expect(asked.filter((one) => one === 'there GET ')).toHaveLength(4)
  })
})

describe('giving an hour', () => {
  it('chooses where, with the Specs of that one, and says it once', async () => {
    signIn(); await open()
    fireEvent.click(screen.getAllByRole('button', { name: 'Schedule' })[0]!)
    const dialog = await screen.findByTestId('schedule-dialog')
    expect(await within(dialog).findByText(/Title 47/)).toBeInTheDocument()
    expect(within(dialog).getAllByText('Where')).toHaveLength(1)
    await pick(dialog)
    fireEvent.click(await within(dialog).findByText(/Title 41/)); expect(within(dialog).queryByText(/Title 47/)).toBeNull()
    expect(within(dialog).getByRole('status')).toHaveTextContent(name); expect(within(dialog).getByRole('status')).not.toHaveTextContent('this computer')
    await act(async () => { fireEvent.click(within(dialog).getByTestId('schedule-confirm')) })
    await waitFor(() => expect(asked).toContain('there POST /items'))
    expect(bodies.at(-1)).toMatchObject({ items: [{ projectId: 'p1', what: { spec: 41 } }] }); expect(asked).not.toContain('here POST /items')
  })

  it('in the dialogs that launch, there is an hour of the other one once it has said what it has', async () => {
    const Launch = () => <WhenChoice chosen={useWhen('p1', { spec: 41 }, 1, true, office())} />
    no = { status: 409, code: 'there-off' }; signIn()
    await act(async () => { render(<Launch />) })
    const tonight = () => within(screen.getByTestId('launch-when-tonight')).getByRole('radio')
    expect(tonight()).toBeDisabled(); expect(within(screen.getByTestId('launch-when-now')).getByRole('radio')).toBeChecked()
    no = null; await act(() => office().store.refresh())
    expect(tonight()).toBeEnabled()
  })
})

describe('what an agent proposes for another computer', () => {
  const card = (intents: object[] = []) => <ScheduleFenceCard {...({ index: 0, messageId: `m${turn}`, conversationId: 'c1', intents, isStreaming: false, elsewhere: false, payload: { computer: name } } as unknown as Parameters<typeof ScheduleFenceCard>[0])} />
  const computer = () => ({ id, name })

  it('is said and accepted with its name', async () => {
    signIn(); plan = () => ({ body: { reason: null, decided: false, outcome: outcome(41), computer: computer() } })
    await act(async () => { render(card()) })
    expect(await screen.findByText('Title 41')).toBeInTheDocument(); expect(document.body).toHaveTextContent(new RegExp(`start.* on ${name}`)); expect(document.body).not.toHaveTextContent('this computer')
    plan = () => ({ body: { groupId: 'g1', startsAt: iso(2), computer: computer() } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Schedule' })) })
    await waitFor(() => expect(document.body).toHaveTextContent(new RegExp(`Scheduled on ${name} for`)))
    expect(asked.filter((one) => one.startsWith('plan'))).toEqual(['plan preview', 'plan apply'])
  })

  it('waits for the person to ask again when that one does not answer', async () => {
    signIn(); plan = () => ({ status: 409, body: { code: 'there-off', error: 'x', computer: computer() } })
    await act(async () => { render(card()) })
    expect(await screen.findByText(new RegExp(`^${name} did not answer`))).toBeInTheDocument()
    plan = () => ({ body: { reason: null, decided: false, outcome: outcome(41), computer: computer() } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try again|retry/i })) })
    expect(await screen.findByText('Title 41')).toBeInTheDocument()
  })

  it('keeps where it was left on its message', async () => {
    await act(async () => { render(card([{ kind: 'schedule-plan', proposalIndex: 0, status: 'accepted', at: iso(0), config: { groupId: 'g1', startsAt: iso(2), computer: computer() } }])) })
    expect(document.body).toHaveTextContent(new RegExp(`Scheduled on ${name} for`)); expect(asked).toEqual([])
  })
})
