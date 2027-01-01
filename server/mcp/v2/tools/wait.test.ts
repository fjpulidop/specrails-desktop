import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'v2-wait-test-token-no-filesystem-access' }))
import type { Counts } from '../../../modules/schedule'
import { scheduleJournalDrafts } from '../core/schedule-events'
import { LoggingMessageNotificationSchema, ResourceUpdatedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { startEventJournal, stopEventJournal, type JournalEvent } from '../../../modules/events-journal'
import { createHarness, call, type Harness } from '../__fixtures__/harness'
import { approxTokens, RESPONSE_BUDGET } from '../core/size-guard'
import { registerV2Surface, v2Catalog } from '../index'
import { registerResourceSubscriptions } from '../../resources'
import { canonicalOf, nextOf, resourceUrisOfEvent, WAIT_MAX_MS } from './wait'

// Slugs no real Specrails home has: a ref the journal never saw reads the project's records from disk.
const SHOP = 'v2-wait-shop'
const WEB = 'v2-wait-web'

const harnesses: Harness[] = []
afterEach(() => { for (const h of harnesses.splice(0)) stopEventJournal(h.db) })

async function setup(options: { resources?: boolean } = {}): Promise<{ h: Harness; client: Client; publish: (msg: Record<string, unknown>) => void }> {
  const h = createHarness({ projects: [
    { id: 'p1', slug: SHOP, name: 'Shop API', path: '/tmp/v2-wait-shop' },
    { id: 'p2', slug: WEB, name: 'Web', path: '/tmp/v2-wait-web' },
  ] })
  harnesses.push(h)
  startEventJournal(h.db, h.ctx.eventBus) // what server/index.ts does at boot
  // registerV2Surface wires the journal notifications (as McpServerManager does, with the session's subscriptions).
  const resources = options.resources ? registerResourceSubscriptions(h.server, h.ctx, { debounceMs: 10 }) : undefined
  registerV2Surface(h.server, h.ctx, { inApp: false, ...(resources ? { resources } : {}) })
  const client = await h.connect()
  return { h, client, publish: (msg) => h.ctx.eventBus.publish(msg as never) }
}

const wait = (client: Client, args: Record<string, unknown>) => call(client, 'specrails_wait', args)
/** A Spec moving, as the app broadcasts it (`spec_record_updated` with its summary). */
const spec = (id: number, state: string, extra: Record<string, unknown> = {}, projectId = 'p1') => ({
  type: 'spec_record_updated', projectId, ticketId: id, summary: { id, state, title: `Spec ${id}`, amendments: { applied: 0, pending: 0 }, ...extra },
})
const stopped = (id: number, reason = 'No progress for three turns.', projectId = 'p1') => spec(id, 'stopped', { stop: { rule: 'noProgress', reason, at: '2026-12-19T10:00:00Z' } }, projectId)
const chain = (id: string, standing: string, extra: Record<string, unknown> = {}, projectId = 'p1') => ({ type: 'spec_chain_updated', projectId, chainId: id, chain: { id, name: `Chain ${id}`, standing, ...extra } })
const tick = () => new Promise((resolve) => setImmediate(resolve))
const specRef = (id: number, slug = SHOP) => `spec:${slug}/${id}`

describe('specrails_wait(until)', () => {
  it('returns at once for refs that already settled, with the next call and nothing pending', async () => {
    const { client, publish } = await setup()
    publish(spec(7, 'building'))
    publish(spec(7, 'delivered', { delivery: { prUrl: 'https://example.test/pr/1' } }))
    await tick()
    const t0 = Date.now()
    const { envelope, isError } = await wait(client, { action: 'until', refs: [specRef(7)] })
    expect(isError).toBe(false)
    expect(Date.now() - t0).toBeLessThan(300)
    expect(envelope.data.timedOut).toBe(false)
    expect(envelope.data.fired).toEqual([expect.objectContaining({
      ref: specRef(7), status: 'delivered', label: 'Delivered', what: 'spec.state', data: { prUrl: 'https://example.test/pr/1' },
      next: { tool: 'specrails_specs', args: { action: 'record', ref: specRef(7) } },
    })])
    expect(envelope.data.pending).toBeUndefined()
    expect(envelope.summary).toBe(`${specRef(7)} is Delivered.`)
  })

  it('blocks, wakes within 500 ms of the transition and resumes from the cursor', async () => {
    const { client, publish } = await setup()
    publish(spec(8, 'building'))
    await tick()
    const pending = wait(client, { action: 'until', refs: [specRef(8), specRef(9, WEB)], timeoutMs: 10_000 })
    await new Promise((resolve) => setTimeout(resolve, 50))
    publish(spec(99, 'delivered'))
    const sent = Date.now()
    publish(stopped(8))
    const { envelope } = await pending
    expect(Date.now() - sent).toBeLessThan(500)
    expect(envelope.data.fired).toEqual([expect.objectContaining({ ref: specRef(8), status: 'needs_you', from: 'running', needs: 'blocked', detail: 'No progress for three turns.' })])
    expect(envelope.data.fired[0].reason).toEqual(expect.any(String))
    expect(envelope.data.pending).toEqual([specRef(9, WEB)])
    const cursor = envelope.data.cursor as string

    // What lands between two calls is not lost: the cursor returns it at once.
    publish(spec(9, 'building', {}, 'p2'))
    publish(spec(9, 'discarded', {}, 'p2'))
    const next = await wait(client, { action: 'until', refs: [specRef(8), specRef(9, WEB)], since: cursor })
    expect(next.envelope.data.fired).toEqual([expect.objectContaining({ ref: specRef(9, WEB), status: 'discarded', from: 'running' })])
    expect(next.envelope.data.pending).toBeUndefined()
  })

  it('follows the Spec of the project that is named, and not the one with its number in another', async () => {
    const { client, publish } = await setup()
    publish(spec(1, 'delivered')); publish(spec(1, 'building', {}, 'p2')); publish(chain('K1', 'done')); publish(chain('K1', 'working', {}, 'p2'))
    await tick()
    const { envelope: still } = await wait(client, { action: 'until', refs: [specRef(1, WEB), `chain:${WEB}/K1`], timeoutMs: 1_000 })
    expect(still.data).toMatchObject({ fired: [], timedOut: true, pending: [specRef(1, WEB), `chain:${WEB}/K1`] })
    publish(spec(1, 'delivered', {}, 'p2'))
    await tick()
    const { envelope: both } = await wait(client, { action: 'until', refs: [specRef(1), specRef(1, WEB)] })
    expect(both.data.fired.map((item: { ref: string }) => item.ref).sort()).toEqual([specRef(1), specRef(1, WEB)])
    // One that waits for the person in each of the two is told of in both.
    publish(stopped(2)); publish(stopped(2, 'The provider asks to sign in.', 'p2'))
    const { envelope: needed } = await wait(client, { action: 'until', since: both.data.cursor })
    expect(needed.data.fired.map((item: { ref: string }) => item.ref).sort()).toEqual([specRef(2), specRef(2, WEB)])
  })

  it('wakes when only the person is missing to deliver a Spec, and again after what they asked for then', async () => {
    const { client, publish } = await setup()
    publish(spec(1, 'building'))
    await tick()
    const working = await wait(client, { action: 'until', refs: [specRef(1)], timeoutMs: 1_000 })
    expect(working.envelope.data).toMatchObject({ fired: [], timedOut: true })
    let cursor: string = working.envelope.data.cursor
    for (const [waits, move] of [['word', 'building'], ['findings', 'building'], ['word', 'delivered']] as const) {
      publish(spec(1, move, { waits }))
      const { envelope } = await wait(client, { action: 'until', refs: [specRef(1)], since: cursor })
      expect(envelope.data.fired).toMatchObject([{ ref: specRef(1), status: 'ready_for_review', next: { tool: 'specrails_specs', args: { action: 'record', ref: specRef(1) } } }])
      // Its agent goes on, and then it waits for them once more.
      publish(spec(1, 'building'))
      await tick()
      cursor = envelope.data.cursor
    }
    const asked = await wait(client, { action: 'until', refs: [specRef(1)], timeoutMs: 1_000, since: cursor })
    expect(asked.envelope.data.fired).toEqual([])
  })

  it('says why a Spec stopped, and why a plan is held, as the window says it', async () => {
    const { client, publish } = await setup(), reason = async (message: unknown, ref: string) => { publish(message); await tick(); return (await wait(client, { action: 'until', refs: [ref], lang: 'es' })).envelope.data.fired[0].reason }
    expect(await reason(stopped(21, '6 turns in a row ended without anything changing.'), specRef(21))).toBe('El mismo fallo volvía una y otra vez y nada avanzaba.')
    // That its agent could not even work goes first, with what to put right.
    expect(await reason(spec(22, 'stopped', { stop: { rule: 'noProgress', code: 'signin', reason: 'Its provider asks to sign in.', at: '2026-12-19T10:00:00Z' } }), specRef(22))).toMatch(/inicies sesión/)
    // What its agent wrote is theirs, as they wrote it.
    expect(await reason(spec(23, 'stopped', { stop: { rule: 'personOnly', reason: 'Hace falta la clave de la pasarela.', at: '2026-12-19T10:00:00Z' } }), specRef(23))).toBe('Parada: Hace falta la clave de la pasarela.')
    expect(await reason(chain('K7', 'held', { heldReason: 'prClosed' }), `chain:${SHOP}/K7`)).toMatch(/^Su pull request se cerró sin fusionar/)
    // What refused to start one is told the same way, of a Spec and of one of a plan.
    const refusal = { reason: 'No worktree.', code: 'repository_has_no_commits' }
    expect(await reason(chain('K8', 'held', { heldReason: 'Spec #5 could not be started: No worktree.', heldStart: { spec: 5, ...refusal } }), `chain:${SHOP}/K8`)).toMatch(/: #5 no ha podido empezar\. El repositorio de este proyecto aún no tiene ningún commit\./)
    expect(await reason(spec(24, 'saved', { notStarted: { mode: 'live', at: '2026-12-19T10:00:00Z', ...refusal } }), specRef(24))).toMatch(/^Está guardada, pero no ha podido empezar: El repositorio de este proyecto/)
  })

  it('tells that what they agreed to was saved and could not start', async () => {
    const { client, publish } = await setup()
    const pending = wait(client, { action: 'until', refs: [specRef(7)], for: 'needs_you', timeoutMs: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    publish(spec(7, 'saved'))
    publish(spec(7, 'saved', { notStarted: { reason: 'git worktree add failed' } }))
    expect((await pending).envelope.data.fired).toEqual([expect.objectContaining({ ref: specRef(7), status: 'needs_you', needs: 'blocked', reason: 'It is saved, but it could not start: git worktree add failed' })])
  })

  it('waits app-wide for anything that needs the person: an amendment that waits for an answer', async () => {
    const { client, publish } = await setup()
    const pending = wait(client, { action: 'until', timeoutMs: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    publish(spec(5, 'building', {}, 'p2'))
    publish(spec(5, 'building', { amendments: { applied: 0, pending: 1 } }, 'p2'))
    const { envelope } = await pending
    expect(envelope.data.fired).toEqual([expect.objectContaining({
      ref: specRef(5, WEB), needs: 'question', what: 'spec.state',
      next: { tool: 'specrails_specs', args: { action: 'record', ref: specRef(5, WEB) } },
    })])
    expect(envelope.untrusted).toEqual(['/data/fired/*/title', '/data/fired/*/detail', '/data/fired/*/question'])
  })

  it('wakes once for the Spec that asks the person to sign in, with what tries it again, and not for what is tried meanwhile', async () => {
    const { client, publish } = await setup()
    const atRest = (extra: Record<string, unknown> = {}) => ({ ...spec(12, 'building'), ...extra }), asks = { why: 'signin', of: 'claude', said: '401', since: '2026-12-22T01:00:00Z' }
    // At rest for something that passes: nobody is needed.
    publish(atRest())
    await tick()
    const pending = wait(client, { action: 'until', refs: [specRef(12)], timeoutMs: 10_000 })
    await new Promise((resolve) => setTimeout(resolve, 50))
    publish(atRest({ asks }))
    const { envelope } = await pending
    expect(envelope.data.fired).toEqual([expect.objectContaining({ ref: specRef(12), status: 'needs_you', from: 'running', needs: 'blocked', reason: 'Waiting for you to sign in.', next: { tool: 'specrails_specs', args: { action: 'record', ref: specRef(12), options: { op: 'retry' } } } })])
    // Each try that fails moves its rail again.
    publish(atRest({ asks: { ...asks, said: 'something else' } }))
    await tick()
    expect((await wait(client, { action: 'until', refs: [specRef(12)], since: envelope.data.cursor, timeoutMs: 1_000 })).envelope.data.timedOut).toBe(true)
  })

  it('tells how the reading of an Intent ended, and what it waits for now', async () => {
    const { client, publish } = await setup()
    const read = (id: number, stage: string, extra: Record<string, unknown> = {}) => spec(id, 'intent', { intent: { stage, asks: 0, version: 'v1' }, ...extra })
    for (const id of [31, 32, 33, 34]) publish(read(id, 'checking'))
    await tick()
    const pending = wait(client, { action: 'until', refs: [31, 32, 33, 34].map((id) => specRef(id)), timeoutMs: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    publish(read(31, 'ready'))
    const { envelope } = await pending
    expect(envelope.data.fired).toEqual([expect.objectContaining({ ref: specRef(31), needs: 'approval', reason: 'It is ready and waits for your yes.' })])
    publish(read(32, 'asks')); publish(read(33, 'failed')); publish(read(34, 'unread', { autoCheck: { state: 'needs-you' } }))
    await tick()
    const { envelope: rest } = await wait(client, { action: 'until', refs: [32, 33, 34].map((id) => specRef(id)), since: envelope.data.cursor })
    expect(rest.data.fired.map((item: { ref: string; needs: string; reason: string }) => [item.ref, item.needs, item.reason])).toEqual([
      [specRef(32), 'question', 'It waits for an answer only you can give.'],
      [specRef(33), 'failed', 'It could not be read: agree to it as it is, or have it read again.'],
      [specRef(34), 'question', 'It waits for an answer only you can give.'],
    ])
  })

  it('goes on waiting for one they said yes to that is read again by itself, until it needs them', async () => {
    const { client, publish } = await setup()
    const unread = (why: string) => spec(35, 'intent', { intent: { stage: 'failed', asks: 0, version: 'v1' }, kept: { then: 'alone', why, again: '2026-12-22T10:01:00.000Z' } })
    publish(unread('network'))
    await tick()
    const pending = wait(client, { action: 'until', refs: [specRef(35)], timeoutMs: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    publish(unread('signin'))
    expect((await pending).envelope.data.fired).toEqual([expect.objectContaining({ ref: specRef(35), needs: 'failed' })])
  })

  it('tells why a yes that waited to be read did not go ahead', async () => {
    const { client, publish } = await setup()
    const at = '2026-12-22T10:01:00.000Z', waits = (id: number) => spec(id, 'intent', { intent: { stage: 'checking', asks: 0, version: 'v1' }, kept: { then: 'alone' } })
    const lapses = (id: number, stage: string, lapsed: object) => spec(id, 'intent', { intent: { stage, asks: 0, version: 'v2' }, kept: null, lapsed: { then: 'alone', at, ...lapsed } })
    for (const id of [36, 37, 38]) publish(waits(id))
    await tick()
    const pending = wait(client, { action: 'until', refs: [specRef(36)], timeoutMs: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    publish(lapses(36, 'ready', { why: 'changed' }))
    const { envelope } = await pending
    expect(envelope.data.fired).toEqual([expect.objectContaining({ needs: 'approval', reason: 'Your yes did not go ahead: it has changed since you gave it. Read it again and decide.' })])
    publish(lapses(37, 'unread', { why: 'refused', reason: 'There is no room on this disk.' })); publish(lapses(38, 'asks', { why: 'asks' }))
    await tick()
    const { envelope: rest } = await wait(client, { action: 'until', refs: [specRef(37), specRef(38)], since: envelope.data.cursor })
    expect(rest.data.fired.map(({ needs, reason }: { needs: string; reason: string }) => [needs, reason])).toEqual([['approval', 'Your yes did not go ahead: There is no room on this disk.'], ['question', 'Your yes did not go ahead: it has a question only you can answer.']])
  })

  it('scopes to a project and supports changed and any', async () => {
    const { client, publish } = await setup()
    const scoped = wait(client, { action: 'until', project: SHOP, timeoutMs: 3_000 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    publish(stopped(21, 'x', 'p2'))
    publish(stopped(11, 'y', 'p1'))
    expect((await scoped).envelope.data.fired.map((i: { ref: string }) => i.ref)).toEqual([specRef(11)])

    publish(spec(10, 'saved'))
    await tick()
    const changed = wait(client, { action: 'until', refs: [specRef(10)], for: 'changed', timeoutMs: 3_000 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    publish(spec(10, 'building'))
    const changedItem = (await changed).envelope.data.fired[0]
    expect(changedItem).toMatchObject({ ref: specRef(10), status: 'running', from: 'queued' })
    expect(changedItem.next).toBeUndefined()

    // any: the ref's changes plus anything that needs the person, here a chain Specrails held.
    const any = wait(client, { action: 'until', refs: [specRef(10)], for: 'any', timeoutMs: 3_000 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    publish(chain('K1', 'held', { heldReason: 'The checks of the last Spec failed.' }, 'p2'))
    expect((await any).envelope.data.fired[0]).toMatchObject({
      ref: `chain:${WEB}/K1`, status: 'needs_you', needs: 'blocked', detail: 'The checks of the last Spec failed.',
      next: { tool: 'specrails_specs', args: { action: 'record', project: WEB, options: { op: 'chains' } } },
    })
  })

  it('times out without failing and keeps the cursor at the head', async () => {
    const { client, publish } = await setup()
    publish(spec(31, 'building'))
    await tick()
    const t0 = Date.now()
    const { envelope, isError } = await wait(client, { action: 'until', refs: [specRef(31)], timeoutMs: 1_000 })
    expect(isError).toBe(false)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(950)
    expect(envelope.data).toMatchObject({ fired: [], timedOut: true, pending: [specRef(31)] })
    expect(envelope.summary).toMatch(/Nothing changed in 1 s/)
    const again = await wait(client, { action: 'until', refs: [specRef(31)], since: envelope.data.cursor, timeoutMs: 1_000 })
    expect(again.envelope.data.timedOut).toBe(true)
  })

  it('keeps a burst of wake-ups under 800 tokens and loses nothing across calls', async () => {
    const { client, publish } = await setup()
    const head = await wait(client, { action: 'events' })
    for (let i = 0; i < 20; i++) publish(stopped(100 + i, `${'The verification kept failing on the schema migration plan '.repeat(4)}#${i}`))
    await tick()
    const seen = new Set<string>()
    let cursor = head.envelope.data.cursor as string
    for (let round = 0; round < 20 && seen.size < 20; round++) {
      const { envelope, text } = await wait(client, { action: 'until', since: cursor, timeoutMs: 1_000 })
      expect(approxTokens(text)).toBeLessThanOrEqual(RESPONSE_BUDGET.waitWake)
      expect(envelope.page).toBeUndefined()
      for (const item of envelope.data.fired) seen.add(item.ref)
      cursor = envelope.data.cursor
      if (envelope.data.timedOut) break
    }
    expect(seen.size).toBe(20)
  })

  it('a chain that a Spec stopped wakes the person; one they held themselves does not', async () => {
    const { client, publish } = await setup()
    publish(chain('K2', 'working'))
    publish(chain('K2', 'held'))
    await tick()
    const held = await wait(client, { action: 'until', refs: [`chain:${SHOP}/K2`] })
    expect(held.envelope.data.fired).toEqual([expect.objectContaining({ ref: `chain:${SHOP}/K2`, status: 'paused' })])
    expect(held.envelope.data.fired[0].needs).toBeUndefined()
    publish(chain('K3', 'working'))
    publish(chain('K3', 'stopped'))
    await tick()
    const stoppedChain = await wait(client, { action: 'until', refs: [`chain:${SHOP}/K3`] })
    expect(stoppedChain.envelope.data.fired).toEqual([expect.objectContaining({ ref: `chain:${SHOP}/K3`, status: 'needs_you', needs: 'blocked', reason: 'One of its Specs stopped; the ones behind it wait.' })])
  })

  it('resumes a cursor after the journal restarts', async () => {
    const { h, client, publish } = await setup()
    publish(spec(41, 'building'))
    await tick()
    const first = await wait(client, { action: 'events' })
    stopEventJournal(h.db) // process restart: boot reopens the journal on the same database
    startEventJournal(h.db, h.ctx.eventBus)
    const pending = wait(client, { action: 'until', refs: [specRef(41)], since: first.envelope.data.cursor, timeoutMs: 3_000 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    publish(spec(41, 'delivered'))
    const { envelope } = await pending
    expect(envelope.warnings).toBeUndefined()
    expect(envelope.data.fired).toEqual([expect.objectContaining({ ref: specRef(41), status: 'delivered', from: 'running' })])
  })

  it('rejects bad refs, kinds it cannot follow, too many refs and foreign cursors', async () => {
    const { client } = await setup()
    expect((await wait(client, { action: 'until', refs: ['nonsense'] })).envelope.error.code).toBe('invalid_input')
    for (const ref of [`project:${SHOP}`, 'inbox:x']) {
      const kind = await wait(client, { action: 'until', refs: [ref] })
      expect(kind.envelope.error).toMatchObject({ code: 'invalid_input' })
      expect(kind.envelope.error.message).toMatch(/Supported: spec, chain, mission, clone/)
    }
    expect((await wait(client, { action: 'until', refs: Array.from({ length: 21 }, (_, i) => specRef(i + 1)) })).envelope.error.code).toBe('invalid_input')
    expect((await wait(client, { action: 'until', refs: ['spec:nope/1'] })).envelope.error.code).toBe('not_found')
    expect((await wait(client, { action: 'until', since: 'garbage!' })).envelope.error.code).toBe('invalid_input')
    expect((await wait(client, { action: 'until', timeoutMs: WAIT_MAX_MS + 1 })).isError).toBe(true)
    const foreign = Buffer.from(JSON.stringify({ v: 1, o: 3, k: 'journal', i: 'other-epoch' })).toString('base64url')
    const reset = await wait(client, { action: 'until', since: foreign, timeoutMs: 1_000 })
    expect(reset.envelope.warnings).toEqual(['The cursor belongs to another journal; waiting from now on.'])
  })
})

describe('specrails_wait(events)', () => {
  it('pages the journal oldest first after a cursor, and tails it without one', async () => {
    const { client, publish } = await setup()
    for (let i = 0; i < 6; i++) { publish(spec(200 + i, 'building')); publish(spec(200 + i, 'delivered')) }
    publish({ type: 'log', line: 'never journaled' })
    await tick()
    const tail = await wait(client, { action: 'events', limit: 3 })
    expect(tail.envelope.data.items.map((i: { ref: string; status: string }) => `${i.ref}:${i.status}`)).toEqual([`${specRef(204)}:delivered`, `${specRef(205)}:running`, `${specRef(205)}:delivered`])
    expect(tail.envelope.summary).toBe('3 events.')

    const start = Buffer.from(JSON.stringify({ v: 1, o: 0, k: 'journal', i: tail.envelope.data.cursor && JSON.parse(Buffer.from(tail.envelope.data.cursor, 'base64url').toString()).i })).toString('base64url')
    const page1 = await wait(client, { action: 'events', since: start, limit: 5 })
    expect(page1.envelope.data.items).toHaveLength(5)
    expect(page1.envelope.page).toMatchObject({ truncated: true })
    const page2 = await wait(client, { action: 'events', since: page1.envelope.page.cursor, limit: 100 })
    expect(page2.envelope.data.items).toHaveLength(7)
    expect(page2.envelope.data.items[0]).toMatchObject({ ref: specRef(202), status: 'delivered', from: 'running' })
    expect(page2.envelope.page).toMatchObject({ cursor: null, truncated: false })

    const needing = await wait(client, { action: 'events', since: start, for: 'needs_you' })
    expect(needing.envelope.data.items).toEqual([])
    expect(needing.envelope.summary).toBe('No events.')
  })

  it('stays inside the summary budget with a full page of long rows', async () => {
    const { client, publish } = await setup()
    for (let i = 0; i < 100; i++) publish(stopped(300 + i, 'q'.repeat(230)))
    await tick()
    const { envelope, text } = await wait(client, { action: 'events', limit: 100 })
    expect(approxTokens(text)).toBeLessThanOrEqual(RESPONSE_BUDGET.summaryCap)
    expect(envelope.data.more).toBe(true)
  })
})

describe('wake-up wording and offers', () => {
  it('maps journal rows through the core status vocabulary', () => {
    const row = (refKind: JournalEvent['refKind'], status: string, kind = 'x', hold: string | null = null) => ({ refKind, kind, status, hold, attention: null })
    expect(canonicalOf(row('spec', 'building', 'spec.state'))).toBe('running')
    expect(canonicalOf(row('spec', 'stopped', 'spec.state', 'noProgress'))).toBe('needs_you')
    expect(canonicalOf(row('spec', 'closed', 'spec.state'))).toBe('integrated')
    expect(canonicalOf(row('spec', 'saved', 'spec.state', 'start'))).toBe('needs_you')
    // One of the rails that wait asks for all of them: of whoever waits for it, it needs the person.
    for (const hold of ['signin', 'engine']) expect(canonicalOf(row('spec', 'building', 'spec.state', hold)), hold).toBe('needs_you')
    // A card's own status when only the card changed.
    expect(canonicalOf(row('spec', 'in_progress'))).toBe('running')
    expect(canonicalOf(row('spec', 'deleted'))).toBe('discarded')
    expect(canonicalOf(row('chain', 'held', 'chain.standing', 'specrails'))).toBe('needs_you')
    expect(canonicalOf(row('chain', 'held', 'chain.standing', 'person'))).toBe('paused')
    expect(canonicalOf(row('chain', 'dissolved', 'chain.standing'))).toBe('cancelled')
    expect(canonicalOf(row('mission', 'completed'))).toBe('succeeded')
  })

  it('a list of what is scheduled settles when its night is over, and wakes for what of it needs the person', () => {
    const counts: Counts = { needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 0, mergeable: 0, stopped: 0, behind: 0, missed: 0 }
    const row = (moment: 'ahead' | 'working' | 'over', some: Partial<Counts> = {}, hold: { code: string } | null = null) => {
      const [draft] = scheduleJournalDrafts({ type: 'desktop.schedule', lists: [{ id: 'g1', moment, counts: { ...counts, ...some }, hold }] })
      return [canonicalOf({ refKind: draft.refKind, kind: draft.kind, status: draft.status ?? null, hold: draft.hold ?? null, attention: draft.attention ?? null }), draft.settled]
    }
    expect([row('ahead', { ready: 2 }), row('ahead', { ready: 1, needsYou: 1 }), row('working', { working: 1 })]).toEqual([['queued', false], ['needs_you', false], ['running', false]])
    // What passes by itself wakes nobody.
    expect([row('working', { paused: 1 }, { code: 'quota' })[0], row('working', { paused: 1 }, { code: 'signin' })[0]]).toEqual(['blocked', 'needs_you'])
    expect([row('over', { delivered: 2 }), row('over', { delivered: 1, missed: 1 })]).toEqual([['succeeded', true], ['needs_you', true]])
    expect(scheduleJournalDrafts({ type: 'desktop.projects' })).toEqual([])
  })

  it('only ever points at catalog actions', () => {
    const catalog = v2Catalog()
    const kinds = ['spec', 'chain', 'mission', 'clone', 'schedule'] as const
    const holds = [null, 'provider_limit', 'specrails', 'person', 'noProgress', 'signin'] as const
    for (const refKind of kinds) for (const hold of holds) for (const kind of ['x', 'spec.state', 'chain.standing']) {
      const next = nextOf({ refKind, hold, attention: 'blocked', kind }, refKind === 'chain' ? `chain:${SHOP}/K1` : `${refKind}:x`)
      expect(catalog.byName.get(next.tool)?.actions[String(next.args.action)], `${next.tool}(${next.args.action})`).toBeDefined()
    }
  })
})

describe('notifications', () => {
  it('sends a notice for rows that need the person', async () => {
    const { client, publish } = await setup()
    const notices: unknown[] = []
    client.setNotificationHandler(LoggingMessageNotificationSchema, (notification) => { notices.push(notification.params) })
    publish(spec(51, 'building'))
    publish(stopped(51))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(notices).toEqual([expect.objectContaining({ level: 'notice', logger: 'specrails', data: expect.objectContaining({ ref: specRef(51), needs: 'blocked', status: 'needs_you' }) })])
  })

  it('sends resources/updated for subscribed resources a journal row changes', async () => {
    const { client, publish } = await setup({ resources: true })
    const updated: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (notification) => { updated.push(notification.params.uri) })
    await client.subscribeResource({ uri: 'specrails://projects/p1/board' })
    publish(spec(61, 'building'))
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(updated).toEqual(['specrails://projects/p1/board'])
    expect(resourceUrisOfEvent({ refKind: 'spec', refId: '7', projectId: 'p1' })).toEqual(['specrails://status', 'specrails://projects/p1/board'])
    expect(resourceUrisOfEvent({ refKind: 'chain', refId: 'K1', projectId: null })).toEqual(['specrails://status'])
    expect(resourceUrisOfEvent({ refKind: 'mission', refId: 'c1', projectId: null })).toEqual(['specrails://missions/c1'])
    expect(resourceUrisOfEvent({ refKind: 'clone', refId: 'x', projectId: null })).toEqual([])
  })
})
