// What is asked from here of a Spec or a chain that another computer builds, and building one on another computer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../../../../test-utils'

vi.mock('../../../../hooks/useSharedWebSocket', async (original) => ({ ...await original<object>(), useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', async (original) => ({ ...await original<object>(), notifyError }))
vi.mock('../../../../lib/tauri-shell', () => ({ openExternalUrl: vi.fn(async () => true), isTauri: () => false }))
vi.mock('../../../missions/components/useAgentProviderCatalog', () => ({ useAgentProviderCatalog: () => ({ status: 'ready', models: [{ value: 'local-model', label: 'Local model', default: true }], efforts: [], customModelAliases: false }) }))
vi.mock('../../../providers/hooks/useAvailableProviders', () => ({ useAvailableProviders: () => ({ availableIds: ['claude'], labels: { claude: 'Claude Code' } }) }))

import { setActiveProjectId as setApiProject } from '../../../../lib/api'
import { askableView, fakeOrders } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import type { BuildView, CloudView, OrderCheck, SpecAsks } from '../../../cloud-profiles/lib/types'
import { specChainsStore } from '../../lib/spec-chains-store'
import type { SpecRecord, SpecStanding } from '../../lib/spec-record'
import { specStandingStore } from '../../lib/spec-standing-store'
import { ChainCard } from '../spec-chain/ChainCard'
import { chainOf, RULES } from '../spec-chain/__tests__/chain-fixtures'
import { SpecPanel } from '../spec-panel/SpecPanel'
import { fakeServer, specRecord, standingOf } from '../spec-panel/__tests__/spec-panel-fixtures'

const CHECK: OrderCheck = {
  app: '5.0.0', item: 'free', missing: { tools: [], variables: [], repositories: [] }, places: { total: 2, taken: 1 },
  agents: [{ id: 'claude', name: 'Claude Code', usual: true, models: [{ id: 'small', name: 'Small' }, { id: 'big', name: 'Big', usual: true }], efforts: [] }, { id: 'codex', name: 'Codex', models: [{ id: 'other', name: 'Other' }], efforts: [] }],
}
const there = (asks?: SpecAsks, item: BuildView['item'] = { spec: 7 }): BuildView => ({ projectId: 'p1', item, computer: { id: 'office', name: 'Office', here: false, lastSeenAt: new Date().toISOString() }, ...(asks ? { progress: { workedMs: 0, spentUsd: null, turns: 1, asks } } : {}) })
const click = (id: string) => fireEvent.click(screen.getByTestId(id))
/** The panel of the Spec #7, or the card of a chain, with the routes of the project and of the cloud. */
function shown(view: CloudView, record: Partial<SpecRecord> | null, chain = chainOf(), standing: Partial<SpecStanding> = {}) {
  const orders = fakeOrders(view), spec = specRecord({ title: 'Export', ...record })
  const server = fakeServer(() => standingOf(spec, standing), (call) => orders.answer(call) ?? (/\/spec-rules$/.test(call.path) ? { body: { rules: RULES, changed: [], defaults: RULES } } : /\/commands$/.test(call.path) ? { body: { commands: [] } } : /\/spec-chains$/.test(call.path) ? { body: { chains: record ? [] : [chain] } } : undefined))
  render(record ? <SpecPanel projectId="p1" specId={7} /> : <ChainCard projectId="p1" chain={chain} />)
  /** What was asked to be done: a look changes nothing. */
  return { orders, ofProject: () => server.calls.filter(({ path }) => !path.includes('/api/cloud')), asked: () => orders.sent.filter(({ kind }) => kind !== 'check') }
}
const ofSpec = { to: 'office', projectId: 'p1', item: 'spec/7' }
beforeEach(() => { specStandingStore.reset(); specChainsStore.reset(); vi.clearAllMocks(); setApiProject('p1') })
afterEach(() => { cleanup(); cloudStore.reset(); setApiProject(null); vi.unstubAllGlobals() })

describe('a Spec that another computer builds', () => {
  const amendment = { id: 'A3', change: 'changed' as const, criterionId: 'C1', before: 'It exports all.', after: 'It exports some.', reason: 'The API gives no more.', at: '', by: 'agent' as const, state: 'pending' as const }

  it('is only read with a cloud that does not carry orders yet, as until now', async () => {
    shown({ ...askableView({ builds: [there({ build: 'S1' })] }), orders: { ready: false, from: [], sent: [] } }, { state: 'building', mode: 'alone' })
    expect(await screen.findByTestId('built-elsewhere-note')).toBeInTheDocument()
    expect(screen.queryByTestId('spec-orders')).toBeNull()
  })
  it('says what is left as its record tells it, and that only that computer knows the rest, until it asks whether to deliver it', async () => {
    const view = (asks: SpecAsks) => ({ builds: [there(asks)] }), afar = { gaps: [{ kind: 'proof' as const, refs: ['C1'], text: '' }, { kind: 'verification' as const, notKnown: true as const, text: '' }], notKnown: ['lastVerification', 'candidateHash', 'undelivered'] as const }
    const { orders } = shown(askableView(view({ build: 'S1' })), { state: 'building', mode: 'live' }, undefined, afar)
    expect(within(await screen.findByTestId('spec-gaps')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['C1 has no proof yet.', 'Only Office knows whether this content is verified and reviewed: the work is there.'])
    expect(screen.queryByTestId('spec-verification')).toBeNull()
    act(() => orders.show(view({ delivery: { waits: 'word', seen: 'S1' } })))
    expect(await screen.findByTestId('spec-order-deliver-row')).toHaveTextContent('Everything passes. Deliver it?')
    expect(screen.queryByTestId('spec-gaps')).toBeNull()
  })
  it('says how to allow it when that computer takes no orders from this one, and offers nothing', async () => {
    shown(askableView({ builds: [there({ build: 'S1' })] }, { there: { app: '5', accepts: false, projects: ['shop'] } }), { state: 'building', mode: 'alone' })
    expect(await screen.findByTestId('spec-orders-why')).toHaveTextContent('accept on Office the orders of this computer')
    expect(within(screen.getByTestId('spec-orders')).queryByRole('button')).toBeNull()
  })
  it('is stopped there after asking, with what was seen when it was asked', async () => {
    const { orders, asked } = shown(askableView({ builds: [there({ build: 'S1' })] }), { state: 'building', mode: 'alone' })
    fireEvent.click(await screen.findByTestId('spec-order-stop'))
    expect(await screen.findByTestId('spec-order-stop-dialog')).toHaveTextContent('Stop building it on Office?')
    expect(asked()).toEqual([])
    act(() => orders.show({ builds: [there({ build: 'S2' })] }))
    click('spec-order-stop-confirm')
    await waitFor(() => expect(asked()).toEqual([{ ...ofSpec, kind: 'spec.stop', seen: 'S1' }]))
    await waitFor(() => expect(screen.getByTestId('order-status')).toHaveTextContent('Stop Spec #7 “Export” · Waiting for Office'))
    expect(screen.getByTestId('spec-order-stop')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel: Stop Spec #7 “Export”' }))
    await waitFor(() => expect(screen.getByTestId('order-status')).toHaveTextContent('Cancelled'))
    expect(screen.getByTestId('spec-order-stop')).toBeEnabled()
    act(() => orders.settle({ state: 'refused', code: 'changed' }))
    expect(screen.getByTestId('order-status')).toHaveTextContent('Not done. It was no longer as you had seen it.')
  })
  it('its agent’s changes are answered one by one, each with its own', async () => {
    const { orders, asked } = shown(askableView({ builds: [there({ changes: [{ id: 'A3', seen: 'S3' }, { id: 'A4', seen: 'S4' }, { id: 'A9', seen: 'not here yet' }] })] }), { state: 'building', mode: 'live', amendments: [amendment, { ...amendment, id: 'A4', after: 'It exports none.' }] })
    const [first, second, ...none] = await screen.findAllByTestId('spec-order-amendment')
    expect(none).toEqual([])
    expect(first).toHaveTextContent('The agent asks to change C1It exports all.It exports some.The API gives no more.')
    fireEvent.click(within(first!).getByText('Accept'))
    await waitFor(() => expect(within(first!).getByText('Reject')).toBeDisabled())
    fireEvent.click(within(second!).getByText('Reject'))
    await waitFor(() => expect(asked()).toEqual([{ ...ofSpec, kind: 'spec.answer', seen: 'S3', change: 'A3', accept: true }, { ...ofSpec, kind: 'spec.answer', seen: 'S4', change: 'A4', accept: false }]))
    act(() => orders.settle({ state: 'expired' }, 'o1'))
    expect(within(first!).getByText('Accept')).toBeEnabled()
  })
  it('is delivered from here when that is all it waits for', async () => {
    const { asked } = shown(askableView({ builds: [there({ delivery: { waits: 'word', seen: 'S5' } })] }), { state: 'building', mode: 'live' })
    fireEvent.click(await screen.findByTestId('spec-order-deliver'))
    await waitFor(() => expect(asked()).toEqual([{ ...ofSpec, kind: 'spec.deliver', seen: 'S5', acceptFindings: [] }]))
    await waitFor(() => expect(screen.getByTestId('spec-order-deliver')).toBeDisabled())
  })
  it('with findings that block only after reading them, and lets through only those', async () => {
    const finding = { id: 'R1', blocking: true, about: 'criterion', text: 'The total is wrong.', state: 'open' as const, openedIn: 1 }
    const { orders, asked } = shown(askableView({ builds: [there({ delivery: { waits: 'findings', findings: ['R1'], seen: 'S6' } })] }), { state: 'building', mode: 'live', findings: [finding, { ...finding, id: 'R2', text: 'Another one.' }] })
    fireEvent.click(await screen.findByTestId('spec-order-deliver-with-findings'))
    expect(await screen.findByTestId('spec-order-findings-dialog')).toHaveTextContent('R1: The total is wrong.')
    act(() => orders.show({ builds: [there({ delivery: { waits: 'findings', findings: ['R1', 'R2'], seen: 'S7' } })] }))
    expect(screen.getByTestId('spec-order-findings-dialog')).not.toHaveTextContent('Another one.')
    click('spec-order-findings-confirm')
    await waitFor(() => expect(asked()).toEqual([{ ...ofSpec, kind: 'spec.deliver', seen: 'S6', acceptFindings: ['R1'] }]))
  })
  it('that stopped is discarded, or built again there with the rules it has', async () => {
    const { orders, asked, ofProject } = shown(askableView({ builds: [there()] }), { state: 'stopped', mode: 'alone', stop: { rule: 'person', reason: 'The person stopped the build.', at: '' } })
    expect(await screen.findByTestId('spec-order-stopped')).toHaveTextContent('You stopped it.')
    // Nothing here says that it is still being built.
    expect(screen.getByTestId('built-elsewhere-note')).toHaveTextContent('This Spec is stopped on Office.')
    expect(screen.getByTestId('built-elsewhere')).toHaveTextContent(/^On Office$/)
    click('spec-order-discard')
    fireEvent.click(await screen.findByTestId('spec-order-discard-confirm'))
    await waitFor(() => expect(asked()).toEqual([{ ...ofSpec, kind: 'spec.discard' }]))
    await waitFor(() => expect(screen.getByTestId('spec-order-again')).toBeDisabled())
    act(() => orders.settle({ state: 'refused', code: 'changed' }))
    click('spec-order-again')
    const dialog = await screen.findByTestId('spec-launch-dialog')
    expect(within(dialog).queryByTestId('where-here')).toBeNull()
    expect(within(dialog).queryByText('More rules')).toBeNull()
    expect(within(dialog).getByTestId('where-office')).toBeChecked()
    fireEvent.click(await screen.findByRole('button', { name: 'Launch on Office' }))
    await waitFor(() => expect(asked()[1]).toEqual({ ...ofSpec, kind: 'spec.start' }))
    await waitFor(() => expect(screen.queryByTestId('spec-launch-dialog')).toBeNull())
    expect(ofProject()).toEqual([])
  })
  it('of a computer that is not in the account any more is asked nothing', async () => {
    shown(askableView({ builds: [there({ build: 'S1' })], left: ['office'] }), { state: 'building', mode: 'alone' })
    await screen.findByTestId('built-elsewhere-note')
    expect(screen.queryByTestId('spec-orders')).toBeNull()
  })
})

describe('the person’s own stop, on this computer', () => {
  it('stops it after asking', async () => {
    const { ofProject } = shown(askableView(), { state: 'building', mode: 'alone' })
    fireEvent.click(await screen.findByTestId('spec-panel-more'))
    fireEvent.click(await screen.findByTestId('spec-action-stop'))
    expect(await screen.findByTestId('spec-stop-dialog')).toHaveTextContent('Its agent is interrupted. What it did stays')
    click('spec-stop-confirm')
    await waitFor(() => expect(ofProject()).toEqual([{ method: 'POST', path: '/tickets/7/build/stop-by-person', body: {} }]))
  })
})

describe('where a Spec is built', () => {
  const launching = async (view: CloudView, record: Partial<SpecRecord> = {}) => {
    const it = shown(view, record)
    fireEvent.click(await screen.findByTestId(record.state === 'building' ? 'spec-go-alone' : 'spec-build-alone'))
    return { ...it, dialog: await screen.findByTestId('spec-launch-dialog') }
  }

  it('is not asked when there is nowhere else, and then it is launched here as always', async () => {
    const { ofProject } = await launching(askableView({ orders: { ready: false, from: [], sent: [] } }))
    expect(screen.queryByTestId('where-to-build')).toBeNull()
    await waitFor(() => expect(screen.getByTestId('spec-launch-confirm')).toBeEnabled())
    click('spec-launch-confirm')
    await waitFor(() => expect(ofProject().at(-1)).toMatchObject({ path: '/tickets/7/build/start', body: { mode: 'alone' } }))
  })
  it('is this computer unless the person says so, and one that cannot be asked says why', async () => {
    const view = askableView(), office = view.computers[1]!
    await launching({ ...view, computers: [...view.computers, { ...office, id: 'mini', name: 'Mini', there: undefined }, { ...office, id: 'old', name: 'Old', there: { ...office.there!, projects: [] }, lastSeenAt: '2026-12-01T10:00:00Z' }] })
    expect(screen.getByRole('radio', { name: 'This computer' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Office' })).toBeEnabled()
    const mini = screen.getByRole('radio', { name: 'Mini' }), old = screen.getByRole('radio', { name: 'Old' })
    expect([mini, old].map((radio) => (radio as HTMLInputElement).disabled)).toEqual([true, true])
    expect(mini).toHaveAccessibleDescription('On now · It has not said whether it accepts orders. It may have an older version of Specrails.')
    expect(old).toHaveAccessibleDescription(/^Last seen .* · It does not have this project open\.$/)
  })
  it('is never a phone', async () => {
    const view = askableView(), office = view.computers[1]!, phone = { ...office, id: 'phone', name: 'iPhone', phone: true as const, there: undefined }
    await launching({ ...view, computers: [...view.computers, phone, { ...phone, id: 'new', name: 'Tablet', compared: undefined, compare: 'ABCD-EFGH-JKMN-PQRS' }] })
    expect(screen.getAllByTestId(/^where-(?!to-build)/).filter((one) => one.getAttribute('role') === 'radio' || one instanceof HTMLInputElement).map((radio) => radio.getAttribute('data-testid'))).toEqual(['where-here', 'where-office'])
  })
  it('is not asked when the only other one is a phone', async () => {
    const view = askableView()
    await launching({ ...view, computers: [view.computers[0]!, { ...view.computers[1]!, id: 'phone', name: 'iPhone', phone: true }] })
    expect(screen.queryByTestId('where-to-build')).toBeNull()
  })
  it('on another one shows what that one says it has, saves the rules first and asks it with its own agent and model', async () => {
    const { orders, asked, ofProject, dialog } = await launching(askableView())
    fireEvent.click(screen.getByTestId('where-office'))
    expect(await screen.findByTestId('where-asking')).toHaveTextContent('Asking Office what it has…')
    await waitFor(() => expect(orders.sent).toEqual([{ ...ofSpec, kind: 'check' }]))
    act(() => orders.settle({ state: 'done', check: { ...CHECK, missing: { tools: [{ id: 'node', name: 'Node.js', why: 'too_old' }], variables: ['API_KEY'], repositories: [] }, places: { total: 2, taken: 2 } } }))
    const says = await screen.findByTestId('where-says')
    for (const words of ['Missing there: Node.js (Version too old), API_KEY.', 'It is building all it can at once', 'Claude Code', 'Big']) expect(says).toHaveTextContent(words)
    expect(dialog).toHaveTextContent('There it is built with nobody present, and what it spends counts on that computer.')
    fireEvent.click(screen.getByTestId('agent-runtime-selector'))
    fireEvent.click(await screen.findByRole('button', { name: 'Small' }))
    fireEvent.change(within(dialog).getByTestId('spec-rule-minutes'), { target: { value: '30' } })
    click('spec-launch-confirm')
    await waitFor(() => expect(asked()).toEqual([{ ...ofSpec, kind: 'spec.start', engine: { provider: 'claude', model: 'small' } }]))
    expect(ofProject()).toEqual([{ method: 'PUT', path: '/tickets/7/record/rules/budget', body: { value: { minutes: 30, spendUsd: null } } }])
    await waitFor(() => expect(screen.queryByTestId('spec-launch-dialog')).toBeNull())
    // It is still here until that computer begins, and says what it waits for.
    expect(screen.getByTestId('order-status')).toHaveTextContent('Build Spec #7 “Export” · Waiting for Office')
  })
  it('untouched, that computer chooses its agent; and one that has none, or not the Spec, is not asked to build it', async () => {
    const { orders, asked } = await launching(askableView())
    fireEvent.click(screen.getByTestId('where-office'))
    await waitFor(() => expect(orders.sent).toHaveLength(1))
    for (const [check, words] of [[{ ...CHECK, agents: [] }, 'No agent can work there now.'], [{ ...CHECK, item: 'missing' as const }, 'It has not reached that computer yet.']] as const) {
      act(() => orders.settle({ state: 'done', check }))
      expect(await screen.findByTestId('where-says')).toHaveTextContent(words)
      expect(screen.getByTestId('spec-launch-confirm')).toBeDisabled()
    }
    click('where-again')
    await waitFor(() => expect(orders.sent).toHaveLength(2))
    act(() => orders.settle({ state: 'done', check: CHECK }))
    expect(await screen.findByTestId('where-says')).toHaveTextContent('It has everything this project needs.')
    click('spec-launch-confirm')
    await waitFor(() => expect(asked()).toEqual([{ ...ofSpec, kind: 'spec.start' }]))
  })
  it('one that does not answer can be launched there all the same, and what nobody waits for is taken back', async () => {
    const view = askableView({}, { lastSeenAt: '2026-12-01T10:00:00Z' }), { orders } = await launching(view)
    fireEvent.click(screen.getByTestId('where-office'))
    await waitFor(() => expect(screen.getByTestId('where-asking')).toHaveTextContent('Office has not answered. If you launch it, it starts when that computer is back, if that is within the next hour.'))
    await waitFor(() => expect(orders.sent).toHaveLength(1))
    expect(screen.getByTestId('spec-launch-confirm')).toBeEnabled()
    fireEvent.click(screen.getByTestId('where-here'))
    await waitFor(() => expect(orders.cancelled).toEqual(['o1']))
  })
  it('says why it could not even be asked', async () => {
    const { orders } = await launching(askableView())
    orders.refusal = { status: 409, body: { error: 'offline', detail: '' } }
    fireEvent.click(screen.getByTestId('where-office'))
    await waitFor(() => expect(screen.getByTestId('where-asking')).toHaveTextContent('There is no connection with the cloud.'))
    orders.refusal = null
    click('where-again')
    await waitFor(() => expect(orders.sent).toHaveLength(1))
  })
  it('one that is being built here says that it stops, and what does not go', async () => {
    const { dialog } = await launching(askableView(), { state: 'building', mode: 'live' })
    fireEvent.click(screen.getByTestId('where-office'))
    expect(dialog).toHaveTextContent('This computer stops building it. What it had not delivered stays here, for you to decide.')
  })
  it('one that leaves while the dialog is open is not changed for this computer: the person chooses again', async () => {
    const { orders, ofProject } = await launching(askableView())
    fireEvent.click(screen.getByTestId('where-office'))
    await waitFor(() => expect(screen.getByTestId('spec-launch-confirm')).toBeEnabled())
    act(() => orders.show({ computers: orders.view.computers.slice(0, 1) }))
    expect(screen.getByTestId('where-gone')).toHaveTextContent('The computer that you had chosen is no longer there. Choose where to build it.')
    expect(screen.getByRole('radio', { name: 'This computer' })).not.toBeChecked()
    expect(screen.getByTestId('spec-launch-confirm')).toBeDisabled()
    fireEvent.click(screen.getByTestId('where-here'))
    expect(screen.queryByTestId('where-gone')).toBeNull()
    click('spec-launch-confirm')
    await waitFor(() => expect(ofProject().at(-1)).toMatchObject({ path: '/tickets/7/build/start' }))
  })
  it('a refusal leaves the dialog as it was', async () => {
    const { orders } = await launching(askableView())
    fireEvent.click(screen.getByTestId('where-office'))
    await waitFor(() => expect(orders.sent).toHaveLength(1))
    orders.refusal = { status: 409, body: { error: 'nothing_asked', detail: '' } }
    await waitFor(() => expect(screen.getByTestId('spec-launch-confirm')).toBeEnabled())
    click('spec-launch-confirm')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('It has changed since you looked at it'), expect.anything()))
    expect(screen.getByTestId('spec-launch-dialog')).toBeInTheDocument()
  })
})

describe('a chain', () => {
  const ofChain = { to: 'office', projectId: 'p1', item: 'chain/K1' }
  const built = (view: Partial<CloudView> = {}, over: Parameters<typeof chainOf>[0] = {}) => shown(askableView({ builds: [there(undefined, { chain: 'K1' })], ...view }), null, chainOf(over))

  it('that another computer builds is held there, and launched again', async () => {
    const running = built({}, { state: 'running', standing: 'working' })
    click('chain-order-hold')
    await waitFor(() => expect(running.asked()).toEqual([{ ...ofChain, kind: 'chain.hold' }]))
    await waitFor(() => expect(screen.getByTestId('chain-order-hold')).toBeDisabled())
    cleanup()
    const held = built({}, { state: 'held', standing: 'held' })
    click('chain-order-launch')
    await waitFor(() => expect(held.asked()).toEqual([{ ...ofChain, kind: 'chain.launch' }]))
  })
  it('that is finished there has nothing to ask', () => {
    built({}, { state: 'done', standing: 'done' })
    expect(within(screen.getByTestId('chain-orders')).queryByRole('button')).toBeNull()
  })
  it('is launched on another one with the rules on each Spec that has not started, and the agent of that computer', async () => {
    const { orders, asked, ofProject } = shown(askableView(), null, chainOf({ members: [{ ...chainOf().members[0]! }, { ...chainOf().members[1]!, state: 'delivered' }] }))
    click('chain-launch')
    const dialog = await screen.findByTestId('chain-launch-dialog')
    expect(within(dialog).getByTestId('chain-launch-engine')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('where-office'))
    expect(within(dialog).queryByTestId('chain-launch-engine')).toBeNull()
    await waitFor(() => expect(orders.sent).toEqual([{ ...ofChain, kind: 'check' }]))
    act(() => orders.settle({ state: 'done', check: CHECK }))
    fireEvent.change(await within(dialog).findByTestId('spec-rule-minutes'), { target: { value: '45' } })
    click('chain-launch-confirm')
    await waitFor(() => expect(asked()).toEqual([{ ...ofChain, kind: 'chain.launch' }]))
    expect(ofProject()).toEqual([{ method: 'PUT', path: '/tickets/11/record/rules/budget', body: { value: { minutes: 45, spendUsd: null } } }])
    expect(screen.getByTestId('order-status')).toHaveTextContent('Launch the chain K1 “Export” · Waiting for Office')
  })
})
