import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '../../../../test-utils'

let wsHandler: ((msg: unknown) => void) | null = null
const heard = new Map<string, (msg: unknown) => void>()
vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn((id: string, fn: (msg: unknown) => void) => { wsHandler = fn; heard.set(id, fn) }), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/notify-error', () => ({ notifyError }))

import { OPEN_MISSION_EVENT } from '../../../../lib/mission-events'
import { shortTime } from '../../../../lib/relative-time'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import { specChainsStore } from '../../../specs/lib/spec-chains-store'
import { specRailsStore } from '../../../specs/lib/spec-rails-store'
import { specRetries } from '../../../specs/lib/spec-retries'
import type { BuildView } from '../../../cloud-profiles/lib/types'
import type { ArchivedRail, RailRow, SpecChain } from '../../../specs/lib/spec-record'
import { SpecRailsList } from '../SpecRailsList'

const row = (over: Partial<RailRow> = {}): RailRow => ({ id: 7, title: 'Export customers', standing: 'working', conversationId: 'conv-7', workedMs: 125_000, spentUsd: 1.25, limit: { minutes: 240, spendUsd: null }, criteria: { total: 4, proven: 1 }, last: { at: new Date().toISOString(), code: 'continued' }, updatedAt: '', ...over })
let rails: RailRow[]
let limitSpent: string | undefined
let chains: SpecChain[]
let opened: string[]
let archived: ArchivedRail[]
const hearOpen = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener

beforeEach(() => {
  rails = []; chains = []; archived = []; opened = []; wsHandler = null; heard.clear(); limitSpent = undefined
  specChainsStore.reset(); specRailsStore.reset(); cloudStore.reset()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(String(input).endsWith('/spec-chains') ? { chains } : String(input).endsWith('/spec-rails/archived') ? { archived } : { rails, capacity: 2, records: [], ...(limitSpent ? { limitSpent } : {}) }), { status: 200, headers: { 'content-type': 'application/json' } })))
  window.addEventListener(OPEN_MISSION_EVENT, hearOpen)
})
afterEach(() => { window.removeEventListener(OPEN_MISSION_EVENT, hearOpen); vi.useRealTimers() })

describe('the rails of a project', () => {
  it('says what will show there while there are none', async () => {
    render(<SpecRailsList projectId="p1" />)
    expect(await screen.findByTestId('spec-rails-empty')).toHaveTextContent('No rails yet')
  })

  it('shows the chains of the project first, each with its Specs in order, and keeps one in sight until its Specs close', async () => {
    const member = (id: number, state: SpecChain['members'][number]['state'], over: Partial<SpecChain['members'][number]> = {}) => ({ id, title: `Spec ${id}`, state, criteria: { total: 2, proven: 0 }, finished: state === 'closed', ...over })
    const chain = (over: Partial<SpecChain>): SpecChain => ({ id: 'K1', name: 'Milestone 1', state: 'running', standing: 'working', total: 2, done: 0, current: 7, createdAt: '', updatedAt: '', members: [member(7, 'building', { conversationId: 'conv-7' }), member(8, 'saved', { waitsFor: 7 })], ...over })
    chains = [chain({}), chain({ id: 'K2', name: 'Delivered, not merged', state: 'done', standing: 'done', done: 1, total: 1, members: [member(3, 'delivered', { finished: true })] }), chain({ id: 'K3', name: 'Merged long ago', state: 'done', standing: 'done', members: [member(1, 'closed')] })]
    rails = [row(), row({ id: 9, title: 'Built alone', conversationId: 'conv-9' })]
    render(<SpecRailsList projectId="p1" />)
    const shown = await screen.findAllByTestId('spec-chain')
    expect(shown.map((item) => item.getAttribute('data-chain-id'))).toEqual(['K1', 'K2'])
    expect(shown[0]).toHaveTextContent('Milestone 1')
    expect(shown[0]).toHaveTextContent('Waits for #7')
    // Each Spec once: the one of the chain on a rail now says in its chain's row what its rail has done...
    const first = (await screen.findAllByTestId('chain-member'))[0]!
    await waitFor(() => expect(first).toHaveTextContent('1/4 shown'))
    expect(first).toHaveTextContent('2m 5s')
    expect(first.querySelector('[data-testid="spec-rail-line"]')).not.toBeNull()
    // ...and is not listed again under it: the rails below are the Specs built alone.
    const rows = await screen.findAllByTestId('spec-rail-row')
    expect(rows.map((item) => item.getAttribute('data-spec-id'))).toEqual(['9'])
    expect(screen.getByTestId('spec-rails-summary')).toHaveTextContent('2 rails')
    expect(screen.getByTestId('spec-chains').compareDocumentPosition(screen.getByTestId('spec-rails-summary')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  describe('what is over', () => {
    const over = (more: Partial<ArchivedRail>): ArchivedRail => ({ kind: 'chain', id: 'K1', name: 'Milestone 1', outcome: 'completed', at: '2026-12-28T20:30:00.000Z', done: 2, total: 2, members: [{ id: 3, title: 'Cart', state: 'closed', conversationId: 'conv-3' }, { id: 4, title: 'Totals', state: 'closed' }], ...more })

    it('has a tab of its own, which counts it, and each chain unfolds into its Specs', async () => {
      archived = [over({ prUrl: 'https://example.com/pull/1', merged: true }), over({ id: 'K2', name: 'Given up', outcome: 'cancelled', done: 0 }), over({ kind: 'spec', id: '9', name: 'Built alone', done: 1, total: 1, members: [{ id: 9, title: 'Built alone', state: 'closed', conversationId: 'conv-9' }] })]
      const onOpenSpec = vi.fn()
      render(<SpecRailsList projectId="p1" onOpenSpec={onOpenSpec} />)
      await waitFor(() => expect(screen.getByTestId('spec-rails-tab-archived')).toHaveTextContent('Archived3'))
      expect(screen.getByTestId('spec-rails-tab-active')).toHaveTextContent('Active0')
      // Nothing under way is not the same as nothing ever launched.
      expect(screen.getByTestId('spec-rails-empty')).toHaveTextContent('Nothing under way')
      fireEvent.click(screen.getByTestId('spec-rails-tab-archived'))
      const [merged, dropped, alone] = screen.getAllByTestId('archived-rail')
      for (const words of ['Completed', 'Milestone 1', '2/2', 'Pull request merged']) expect(merged).toHaveTextContent(words)
      for (const words of ['Cancelled', '0/2', 'You cancelled it']) expect(dropped).toHaveTextContent(words)
      expect(dropped).not.toHaveTextContent('merged')
      expect(screen.queryByTestId('archived-rail-spec')).toBeNull()
      fireEvent.click(merged!.querySelector('button')!)
      const specs = screen.getAllByTestId('archived-rail-spec')
      expect(specs.map((item) => item.getAttribute('data-spec-id'))).toEqual(['3', '4'])
      fireEvent.click(specs[0]!); fireEvent.click(specs[1]!)
      expect(opened).toEqual(['conv-3'])
      expect(onOpenSpec).toHaveBeenCalledWith(4)
      fireEvent.click(alone!.querySelector('button')!)
      expect(opened).toEqual(['conv-3', 'conv-9'])
    })

    it('passes from one tab to the other by itself when something ends', async () => {
      render(<SpecRailsList projectId="p1" />)
      fireEvent.click(await screen.findByTestId('spec-rails-tab-archived'))
      expect(await screen.findByTestId('archived-rails-empty')).toHaveTextContent('Nothing archived yet')
      archived = [over({})]
      act(() => { for (const hear of heard.values()) hear({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: null }) })
      expect(await screen.findByTestId('archived-rail')).toHaveTextContent('Milestone 1')
    })
  })

  it('says who builds the ones of another computer, and does not count them among the places of this one', async () => {
    const other = { id: 'd2', name: 'Studio', here: false }
    cloudStore.apply({ enabled: true, session: 'in', builds: [{ projectId: 'p1', item: { spec: 7 }, computer: other }, { projectId: 'p2', item: { spec: 9 }, computer: other }, { projectId: 'p1', item: { spec: 9 }, computer: { ...other, here: true } }] })
    rails = [row({ standing: 'queued', conversationId: undefined, last: undefined, workedMs: 0 }), row({ id: 9, title: 'Built here' })]
    const onOpenSpec = vi.fn()
    render(<SpecRailsList projectId="p1" onOpenSpec={onOpenSpec} />)
    const [there, here] = await screen.findAllByTestId('spec-rail-row')
    expect(there).toHaveTextContent('Being built on Studio')
    expect(there).toHaveTextContent('1/4 shown')
    for (const guess of ['Waiting', 'Not started', 'of 4h']) expect(there).not.toHaveTextContent(guess)
    expect(here).toHaveAttribute('data-standing', 'working')
    expect(screen.getByTestId('spec-rails-summary')).toHaveTextContent('1 rail · 1 working')
    fireEvent.click(there!)
    expect(onOpenSpec).toHaveBeenCalledWith(7)
  })

  describe('one that waits for what its agent needs', () => {
    const NOW = Date.parse('2026-12-25T23:00:00.000Z'), SINCE = '2026-12-25T22:40:00.000Z', NEXT = '2026-12-25T23:14:00.000Z'
    const waiting = (over: Partial<RailRow> = {}): RailRow => row({ standing: 'paused-provider', wait: { since: SINCE, next: NEXT, said: 'It answers 529.' }, last: { at: SINCE, code: 'waiting-provider', detail: 'It answers 529.' }, ...over })
    const tick = (ms: number): void => act(() => { vi.advanceTimersByTime(ms) })
    let asked: string[], answer: () => Response
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW })
      specRetries.reset(); notifyError.mockReset()
      asked = []; answer = () => new Response(JSON.stringify({ retrying: 'claude' }), { status: 202 })
      const read = fetch
      vi.stubGlobal('fetch', async (...given: Parameters<typeof fetch>) => { if (given[1]?.method !== 'POST') return read(...given); asked.push(String(given[0]).replace(/^.*\/api/, '')); return answer() })
    })

    it('says when it is tried again, and is tried now when they ask: for a minute it says so, and then when they last did', async () => {
      rails = [waiting()]
      render(<SpecRailsList projectId="p1" />)
      expect(await screen.findByTestId('spec-rail-row')).toHaveTextContent("Waiting for the provider’s service to work again.")
      expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent(`Next try at ${shortTime(NEXT)}`)
      fireEvent.click(screen.getByTestId('spec-rail-retry'))
      expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent(/^Retrying…$/)
      await waitFor(() => expect(asked).toEqual(['/projects/p1/tickets/7/build/retry']))
      tick(55_000)
      expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent(/^Retrying…$/)
      tick(10_000)
      expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent(`Last try: ${shortTime(NOW)}Next try at ${shortTime(NEXT)}`)
      expect(screen.getByTestId('spec-rail-retry')).toBeEnabled()
      // It went on, and later it waits again: of this wait nobody has asked anything.
      rails = [waiting({ wait: { since: new Date(NOW + 60_000).toISOString(), next: NEXT } })]
      tick(15_000)
      await waitFor(() => expect(screen.getByTestId('spec-rail-wait')).not.toHaveTextContent('Last try'))
      rails = [row()]
      tick(15_000)
      await waitFor(() => expect(screen.queryByTestId('spec-rail-wait')).toBeNull())
      expect(opened).toEqual([])
    })

    it('says no hour that has passed: until that try ends there is no other', async () => {
      rails = [waiting({ wait: { since: SINCE, next: new Date(NOW + 20_000).toISOString() } })]
      render(<SpecRailsList projectId="p1" />)
      expect(await screen.findByTestId('spec-rail-wait')).toHaveTextContent('Next try at')
      tick(20_000)
      expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent(/^Retry$/)
    })

    it('has no hour while it is the person who has to sign in, and says why it could not be asked', async () => {
      rails = [waiting({ standing: 'paused-signin', wait: { since: SINCE } })]
      render(<SpecRailsList projectId="p1" />)
      expect(await screen.findByTestId('spec-rail-wait')).toHaveTextContent(/^Retry$/)
      answer = () => new Response(JSON.stringify({ error: 'specrails_failure', detail: 'The store is closed.' }), { status: 502 })
      fireEvent.click(screen.getByTestId('spec-rail-retry'))
      await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ detail: 'The store is closed.' })))
      expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent(/^Retry$/)
      // By then it went on by itself.
      answer = () => new Response(JSON.stringify({ error: 'invalid-state', detail: 'It waits for nothing that can be tried again.' }), { status: 409 })
      fireEvent.click(screen.getByTestId('spec-rail-retry'))
      await waitFor(() => expect(asked).toHaveLength(2))
      expect(screen.getByTestId('spec-rail-wait')).toHaveTextContent(/^Retrying…$/)
      expect(notifyError).toHaveBeenCalledTimes(1)
    })

    it('says the same in the row of its chain', async () => {
      chains = [{ id: 'K1', name: 'Milestone 1', state: 'running', standing: 'working', total: 1, done: 0, current: 7, createdAt: '', updatedAt: '', members: [{ id: 7, title: 'Export', state: 'building', standing: 'paused-provider', criteria: { total: 4, proven: 0 }, finished: false }] }]
      rails = [waiting()]
      render(<SpecRailsList projectId="p1" />)
      const member = await screen.findByTestId('chain-member')
      await waitFor(() => expect(member).toHaveTextContent(`Next try at ${shortTime(NEXT)}`))
      fireEvent.click(screen.getByTestId('spec-rail-retry'))
      await waitFor(() => expect(asked).toEqual(['/projects/p1/tickets/7/build/retry']))
      expect(member).toHaveTextContent('Retrying…')
    })
  })

  describe('one that another computer builds', () => {
    const NOW = Date.parse('2026-12-22T12:00:00.000Z'), step = { number: 3, of: 7, text: 'Put the total in the cart' }
    const there = (progress: BuildView['progress'], lastSeenAt = new Date(NOW - 20_000).toISOString()) =>
      cloudStore.apply({ enabled: true, session: 'in', builds: [{ projectId: 'p1', item: { spec: 7 }, computer: { id: 'd2', name: 'Studio', here: false, lastSeenAt }, progress }] })
    const tick = (ms: number): void => act(() => { vi.advanceTimersByTime(ms) })
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW }) })

    it('says how it goes there: its standing, its step, the time that goes on by itself, the spend of everybody and its criteria', async () => {
      const workingSince = new Date(NOW - 125_000).toISOString()
      there({ workedMs: 0, spentUsd: 0.5, turns: 1, workingSince, step })
      rails = [row({ workingSince, step, spentUsd: 0.5, total: { workedMs: 725_000, spentUsd: 1.75, turns: 4 } })]
      render(<SpecRailsList projectId="p1" />)
      const shown = await screen.findByTestId('spec-rail-row')
      for (const words of ['Working alone', 'On Studio', 'Step 3 of 7: Put the total in the cart', '1/4 shown', '12m 5s', '$1.75']) expect(shown).toHaveTextContent(words)
      // Its limits count only what is done there, and that is not what is said here.
      expect(shown).not.toHaveTextContent('of 4h')
      tick(3_000)
      expect(screen.getByTestId('spec-rail-time')).toHaveTextContent('12m 8s')
      expect(screen.getByTestId('spec-rails-summary')).toHaveTextContent('0 rails · 0 working')
    })

    it('says when its computer was last seen, instead of what it was doing, once that is a while ago', async () => {
      there({ workedMs: 300_000, spentUsd: null, turns: 1, step }, new Date(NOW - 9 * 60_000).toISOString())
      rails = [row({ step, workedMs: 300_000 })]
      render(<SpecRailsList projectId="p1" />)
      expect(await screen.findByTestId('spec-rail-row')).toHaveTextContent('Working alone')
      // What the server answers from then on.
      rails = [row({ standing: 'paused-network', workedMs: 300_000 })]
      tick(2 * 60_000)
      await waitFor(() => expect(screen.getByTestId('spec-rail-row')).not.toHaveTextContent('Step 3'))
      const shown = screen.getByTestId('spec-rail-row')
      expect(shown).toHaveTextContent('Last seen 11 minutes ago')
      expect(shown).toHaveTextContent('5m 0s of 4h')
      expect(shown).not.toHaveTextContent(/Working|Paused/)
      expect(shown.querySelector('[data-run-state="working"]')).toBeNull()
    })

    it('says what it did, with no step and no time that grows, when its computer is not in the account any more', async () => {
      const workingSince = new Date(NOW - 125_000).toISOString()
      cloudStore.apply({ enabled: true, session: 'in', builds: [{ projectId: 'p1', item: { spec: 7 }, computer: { id: 'd2', name: 'Studio', here: false, lastSeenAt: null }, progress: { workedMs: 300_000, spentUsd: null, turns: 1 } }] })
      // As it was read before that was known.
      rails = [row({ workingSince, step, workedMs: 300_000 })]
      render(<SpecRailsList projectId="p1" />)
      const shown = await screen.findByTestId('spec-rail-row')
      for (const words of ['Paused: no connection', 'On Studio', '5m 0s of 4h']) expect(shown).toHaveTextContent(words)
      tick(3_000)
      expect(shown).toHaveTextContent('5m 0s of 4h')
      expect(shown).not.toHaveTextContent(/Step|Working|Last seen/)
      expect(shown.querySelector('[data-run-state="working"]')).toBeNull()
    })

    it('one that is over says so however long ago its computer was seen', async () => {
      there({ workedMs: 300_000, spentUsd: null, turns: 1 }, '2026-12-01T10:00:00.000Z')
      rails = [row({ standing: 'stopped', stop: { rule: 'budget', reason: '', at: '' } })]
      render(<SpecRailsList projectId="p1" />)
      expect(await screen.findByTestId('spec-rail-row')).toHaveTextContent('Stopped by: Limit.')
      expect(screen.getByTestId('spec-rail-row')).not.toHaveTextContent('Last seen')
    })

    it('is said in the row of its chain, with its computer when it is not the one that has the chain', async () => {
      chains = [{ id: 'K1', name: 'Milestone 1', state: 'running', standing: 'working', total: 1, done: 0, current: 7, createdAt: '', updatedAt: '', members: [{ id: 7, title: 'Export', state: 'building', standing: 'working', criteria: { total: 4, proven: 0 }, finished: false }] }]
      rails = [row({ step })]
      there({ workedMs: 0, spentUsd: null, turns: 0, step })
      render(<SpecRailsList projectId="p1" />)
      const member = await screen.findByTestId('chain-member')
      await waitFor(() => expect(member).toHaveTextContent('Step 3 of 7: Put the total in the cart'))
      expect(member).toHaveTextContent('On Studio')
      const { builds } = cloudStore.get()
      act(() => cloudStore.apply({ ...cloudStore.get(), builds: [...builds, { ...builds[0]!, item: { chain: 'K1' }, progress: undefined }] }))
      expect(member).not.toHaveTextContent('On Studio')
      expect(screen.getByTestId('built-elsewhere-note')).toHaveTextContent('The chain K1 is being built on Studio.')
      tick(11 * 60_000)
      expect(screen.getByTestId('chain-standing')).toHaveTextContent('Last seen 11 minutes ago')
      expect(member).toHaveTextContent('Last seen 11 minutes ago')
      expect(member).not.toHaveTextContent('Working alone')
    })
  })

  it('says the step a rail of this computer is on, and what it waits for while it is paused', async () => {
    const step = { number: 1, of: 2, text: 'The form' }
    rails = [row({ step }), row({ id: 9, step, standing: 'paused-quota', last: { at: new Date().toISOString(), code: 'waiting-quota' } })]
    render(<SpecRailsList projectId="p1" />)
    const [working, paused] = await screen.findAllByTestId('spec-rail-row')
    expect(working).toHaveTextContent('Step 1 of 2: The form')
    expect(working).toHaveTextContent('2m 5s of 4h')
    expect(paused).toHaveTextContent('Waiting for the provider')
    expect(paused).not.toHaveTextContent('Step 1')
  })

  it('counts one that is built here although another computer moves its chain, and says how it goes', async () => {
    const member = (id: number): SpecChain['members'][number] => ({ id, title: `Spec ${id}`, state: 'building', criteria: { total: 4, proven: 0 }, finished: false })
    chains = [{ id: 'K1', name: 'Milestone 1', state: 'running', standing: 'working', total: 2, done: 0, current: 7, createdAt: '', updatedAt: '', members: [member(7), member(8)] }]
    rails = [row(), row({ id: 8 })]
    const other = { id: 'd2', name: 'Studio', here: false }
    cloudStore.apply({ enabled: true, session: 'in', builds: [{ projectId: 'p1', item: { chain: 'K1' }, computer: other }, { projectId: 'p1', item: { spec: 8 }, computer: other }, { projectId: 'p1', item: { spec: 7 }, computer: { ...other, id: 'd1', here: true } }] })
    render(<SpecRailsList projectId="p1" />)
    expect(await screen.findByTestId('spec-rails-summary')).toHaveTextContent('1 rail · 1 working')
    const [here, there] = await screen.findAllByTestId('chain-member')
    await waitFor(() => expect(here).toHaveTextContent('2m 5s'))
    expect(there).not.toHaveTextContent('2m 5s')
  })

  it('says at the top why the rails wait while a spending limit is used up, with the waiting row paused and its line', async () => {
    limitSpent = "Today's spend of $20.00 has reached the project's daily limit of $20.00."
    rails = [row({ standing: 'paused-limit', last: { at: new Date().toISOString(), code: 'waiting-limit', detail: limitSpent } })]
    render(<SpecRailsList projectId="p1" />)
    expect(await screen.findByTestId('spec-rails-limit-spent')).toHaveTextContent(`Rails wait: ${limitSpent}`)
    expect(screen.getByTestId('spec-rail-row')).toHaveAttribute('data-standing', 'paused-limit')
    expect(screen.getByTestId('spec-rail-row')).toHaveTextContent('Paused: spending limit')
    expect(screen.getByTestId('spec-rail-line')).toHaveTextContent(`Waiting for a spending limit to reset or be raised. ${limitSpent}`)
  })

  it('says nothing about limits while none is used up', async () => {
    rails = [row()]
    render(<SpecRailsList projectId="p1" />)
    await screen.findByTestId('spec-rail-row')
    expect(screen.queryByTestId('spec-rails-limit-spent')).toBeNull()
  })

  it('shows a chain that was not launched even while nothing is on a rail', async () => {
    chains = [{ id: 'K1', name: 'Plan', state: 'draft', standing: 'ready', total: 1, done: 0, createdAt: '', updatedAt: '', members: [{ id: 5, title: 'First', state: 'saved', criteria: { total: 1, proven: 0 }, finished: false }] }]
    render(<SpecRailsList projectId="p1" />)
    expect(await screen.findByTestId('chain-launch')).toBeEnabled()
    expect(screen.queryByTestId('spec-rails-empty')).toBeNull()
  })

  it('shows one row per Spec built alone: where it stands, what it worked and spent, and the supervisor’s last line', async () => {
    rails = [
      row({ id: 9, title: 'Payments', standing: 'stopped', stop: { rule: 'budget', reason: 'The 240 minutes of work set for this Spec are used up.', at: '' }, last: { at: '', code: 'stopped' } }),
      row(),
      row({ id: 3, title: 'Slugs', standing: 'delivered', spentUsd: null, limit: { minutes: 240, spendUsd: null }, workedMs: 300_000, last: { at: new Date().toISOString(), code: 'finished' } }),
    ]
    render(<SpecRailsList projectId="p1" />)
    const rows = await screen.findAllByTestId('spec-rail-row')
    expect(rows.map((item) => [item.getAttribute('data-spec-id'), item.getAttribute('data-standing')])).toEqual([['9', 'stopped'], ['7', 'working'], ['3', 'delivered']])
    expect(screen.getByTestId('spec-rails-summary')).toHaveTextContent('3 rails · 1 working of 2 places')
    expect(rows[0]).toHaveTextContent('Stopped by: Limit. The time or the spend set for this Spec is used up.')
    expect(rows[1]).toHaveTextContent('Working alone')
    expect(rows[1]).toHaveTextContent('A turn ended without a delivery: it told the agent to go on.')
    expect(rows[1]).toHaveTextContent('1/4 shown')
    expect(rows[1]).toHaveTextContent('2m 5s of 4h')
    expect(rows[1]).toHaveTextContent('$1.25')
    // Once it is over its limit no longer matters, and a spend nobody reported is not shown as zero.
    expect(rows[2]).toHaveTextContent('5m 0s')
    expect(rows[2]).not.toHaveTextContent('of 4h')
    expect(rows[2]).not.toHaveTextContent('$')
  })

  it('opens the Spec’s conversation, or the Spec itself when it has none', async () => {
    rails = [row(), row({ id: 8, conversationId: undefined })]
    const onOpenSpec = vi.fn()
    render(<SpecRailsList projectId="p1" onOpenSpec={onOpenSpec} />)
    const rows = await screen.findAllByTestId('spec-rail-row')
    fireEvent.click(rows[0]!)
    expect(opened).toEqual(['conv-7'])
    fireEvent.click(rows[1]!)
    expect(onOpenSpec).toHaveBeenCalledWith(8)
  })

  it('reads again when a Spec of the project changes, and ignores other projects', async () => {
    rails = [row()]
    render(<SpecRailsList projectId="p1" />)
    await screen.findByTestId('spec-rail-row')
    const reads = (): number => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length
    const before = reads()
    rails = [row({ standing: 'delivering' })]
    act(() => { wsHandler?.({ type: 'spec_record_updated', projectId: 'another', ticketId: 7, summary: {} }) })
    expect(reads()).toBe(before)
    act(() => { wsHandler?.({ type: 'spec_record_updated', projectId: 'p1', ticketId: 7, summary: {} }) })
    await waitFor(() => expect(screen.getByTestId('spec-rail-row')).toHaveAttribute('data-standing', 'delivering'))
  })

  it('takes away the row of a Spec when its card is deleted, and shows it again when it is brought back', async () => {
    rails = [row()]
    render(<SpecRailsList projectId="p1" />)
    await screen.findByTestId('spec-rail-row')
    rails = []
    act(() => { wsHandler?.({ type: 'ticket_deleted', projectId: 'p1', ticketId: 7 }) })
    await waitFor(() => expect(screen.queryByTestId('spec-rail-row')).not.toBeInTheDocument())
    rails = [row()]
    act(() => { wsHandler?.({ type: 'ticket_created', projectId: 'p1', ticket: { id: 7 } }) })
    expect(await screen.findByTestId('spec-rail-row')).toBeInTheDocument()
  })
})

describe('a project whose rails are all in chains', () => {
  it('says how many rails there are and lists no Spec twice', async () => {
    chains = [{ id: 'K1', name: 'Milestone 1', state: 'running', standing: 'checks', total: 1, done: 0, current: 7, createdAt: '', updatedAt: '', members: [{ id: 7, title: 'Export customers', state: 'delivered', standing: 'watching-ci', criteria: { total: 4, proven: 4 }, finished: false }] }]
    rails = [row({ standing: 'watching-ci', criteria: { total: 4, proven: 4 } })]
    render(<SpecRailsList projectId="p1" />)
    expect(await screen.findByTestId('spec-rails-summary')).toHaveTextContent('1 rail')
    expect(screen.queryAllByTestId('spec-rail-row')).toHaveLength(0)
    expect(screen.getAllByTestId('chain-member')).toHaveLength(1)
    expect(screen.getByTestId('chain-member')).toHaveTextContent('Watching the checks')
  })
})
