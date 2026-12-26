import { afterEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { MobileEventBus } from '../../../mobile/mobile-event-bus'
import type { DbInstance } from '../../../db/types'
import { createSqliteJournalStore } from '../adapters/sqlite'
import { createEventJournal, matchesFilter, type EventJournal } from '../application'
import type { JournalDraft } from '../domain'
import type { JournalFilter } from '../ports'
import { eventJournalFor, stopEventJournal } from '../runtime'

const open: Array<{ close(): void }> = []
afterEach(() => { for (const item of open.splice(0)) { try { item.close() } catch { /* already closed */ } } })

function setup(options: { now?: () => number; db?: DbInstance } = {}): { db: DbInstance; journal: EventJournal } {
  const db = options.db ?? new Database(':memory:')
  const journal = createEventJournal({ store: createSqliteJournalStore(db), compactIntervalMs: 0, now: options.now })
  open.push(journal, db)
  return { db, journal }
}

const started = (conversationId: string) => ({ type: 'agent_input_started', conversationId })
const completed = (conversationId: string) => ({ type: 'agent_done', conversationId })
const asked = (conversationId: string) => ({ type: 'agent_network_wait', conversationId, wait: { mode: 'manual', reason: 'Offline' } })

function draft(i: number, overrides: Partial<JournalDraft> = {}): JournalDraft {
  return { projectId: `p${i % 100}`, refKind: 'run', refId: `r${i}`, kind: 'run.status', status: i % 7 === 0 ? 'failed' : 'running', hold: null, attention: i % 7 === 0 ? 'failed' : null, settled: i % 7 === 0, title: null, detail: null, data: null, source: 'test', ...overrides }
}

describe('event journal', () => {
  it('appends classified transitions in order and drops repeats', () => {
    const { journal } = setup()
    journal.ingest(started('j1'))
    journal.ingest(started('j1'))
    journal.ingest({ type: 'log', line: 'noise' })
    journal.ingest(asked('j1'))
    journal.ingest(asked('j1'))
    journal.ingest(completed('j1'))
    const { events } = journal.read(0, {}, 50)
    expect(events.map((e) => [e.kind, e.status, e.hold, e.prevStatus])).toEqual([
      ['mission.turn', 'running', null, null],
      ['mission.turn', 'paused', 'network', 'running'],
      ['mission.turn', 'completed', null, 'paused'],
    ])
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3])
  })

  it('records a spec content edit as spec.updated, and drops a broadcast that changes nothing', () => {
    const { journal } = setup()
    const ticket = { id: 9, title: 'Rate limiter', description: 'Limit to 10 rps', status: 'todo', priority: 'medium' }
    journal.ingest({ type: 'ticket_created', projectId: 'p1', ticket })
    journal.ingest({ type: 'ticket_updated', projectId: 'p1', ticket })
    journal.ingest({ type: 'ticket_updated', projectId: 'p1', ticket: { ...ticket, description: 'Limit to 20 rps' } })
    journal.ingest({ type: 'ticket_updated', projectId: 'p1', ticket: { ...ticket, description: 'Limit to 20 rps', status: 'in_progress' } })
    const { events } = journal.read(0, {}, 50)
    expect(events.map((e) => `${e.kind}:${e.status}`)).toEqual(['spec.status:todo', 'spec.updated:todo', 'spec.status:in_progress'])
  })

  it('filters by refs, project, settled and attention identically in SQL and in memory', () => {
    const { journal } = setup()
    const drafts = [...Array.from({ length: 300 }, (_, i) => draft(i, { refId: `r${i % 40}`, status: `s${i}` })), ...['p1', 'p2'].map((projectId) => draft(1, { projectId, refKind: 'spec', refId: '1' }))]
    journal.record(drafts)
    const all = journal.read(0, {}, 1000).events
    const filters: JournalFilter[] = [
      {}, { projectId: 'p3' }, { match: 'settled' }, { match: 'attention' },
      { refs: [{ kind: 'run', id: 'r7' }, { kind: 'run', id: 'r8' }] },
      { refs: [{ kind: 'run', id: 'r8' }], match: 'settled', alsoAttention: true },
      { refs: [{ kind: 'run', id: 'r8' }], projectId: 'p8', match: 'all', alsoAttention: true },
      { refs: [{ kind: 'spec', id: '1', projectId: 'p1' }] }, { refs: [{ kind: 'spec', id: '1' }] }, { refs: [{ kind: 'run', id: 'r8', projectId: 'p1' }] },
    ]
    for (const filter of filters) {
      expect(journal.read(0, filter, 1000).events.map((e) => e.seq), JSON.stringify(filter)).toEqual(all.filter((e) => matchesFilter(filter, e)).map((e) => e.seq))
    }
  })

  it('keeps the Specs and the chains of two projects apart, though they have the same number', () => {
    let clock = Date.parse('2026-11-01T00:00:00Z')
    const { db, journal } = setup({ now: () => clock })
    for (const [refKind, refId] of [['spec', '1'], ['chain', 'K1']] as const) {
      const of = (projectId: string, status: string) => draft(1, { projectId, refKind, refId, status, attention: null, settled: status === 'delivered' })
      const ref = (projectId?: string) => ({ kind: refKind, id: refId, ...(projectId ? { projectId } : {}) })
      journal.record([of('p1', 'building'), of('p2', 'building'), of('p2', 'delivered'), of('p1', 'delivered')])
      // Neither is a repeat of the other's, and each comes from its own state before.
      const rows = journal.read(0, { refs: [ref()] }, 50).events
      expect(rows.map((e) => [e.projectId, e.status, e.prevStatus])).toEqual([['p1', 'building', null], ['p2', 'building', null], ['p2', 'delivered', 'building'], ['p1', 'delivered', 'building']])
      expect(journal.latest([ref('p1'), ref('p2'), ref('p3')])).toEqual(new Map([[`${refKind}:p1/${refId}`, rows[3]], [`${refKind}:p2/${refId}`, rows[2]]]))
    }
    // What came later in one takes nothing of the other away.
    journal.record([draft(1, { projectId: 'p2', refKind: 'spec', refId: '1', status: 'closed', attention: null })])
    journal.flush()
    clock += 2 * 24 * 3600_000
    createSqliteJournalStore(db).compact({ maxAgeMs: 7 * 24 * 3600_000, maxRows: 1000, compactAfterMs: 24 * 3600_000 }, clock)
    expect(journal.read(0, { refs: [{ kind: 'spec', id: '1' }] }, 50).events.map((e) => `${e.projectId}:${e.status}`)).toEqual(['p1:delivered', 'p2:closed'])
  })

  it('pages with a cursor that stays put when nothing matched', () => {
    const { journal } = setup()
    journal.record(Array.from({ length: 30 }, (_, i) => draft(i + 1, { attention: null, settled: false })))
    const first = journal.read(0, {}, 10)
    expect(first.events).toHaveLength(10)
    expect(first.more).toBe(true)
    expect(first.cursorSeq).toBe(10)
    const none = journal.read(0, { match: 'attention' }, 10)
    expect(none).toMatchObject({ events: [], more: false, cursorSeq: 30 })
  })

  it('wakes a waiter within 500 ms of a matching broadcast and ignores others', async () => {
    const { journal } = setup()
    const bus = new MobileEventBus()
    journal.attach(bus)
    journal.attach(bus) // idempotent
    const head = journal.bounds().head
    const waiting = journal.waitFor({ afterSeq: head, filter: { refs: [{ kind: 'mission', id: 'j9' }], match: 'settled' }, limit: 8, timeoutMs: 5_000, settleMs: 20 })
    setTimeout(() => bus.publish(started('j9') as never), 10)
    setTimeout(() => bus.publish(completed('other') as never), 20)
    // Latency from the moment the matching event is actually published (a late timer is not the waiter's delay).
    let sent = 0
    setTimeout(() => { sent = Date.now(); bus.publish(completed('j9') as never) }, 40)
    const outcome = await waiting
    const latency = Date.now() - sent
    expect(outcome.reason).toBe('event')
    expect(outcome.events.map((e) => [e.refId, e.status])).toEqual([['j9', 'completed']])
    expect(latency).toBeLessThan(500)
  })

  it('times out, aborts and interrupts without events', async () => {
    const { journal } = setup()
    expect((await journal.waitFor({ afterSeq: 0, filter: {}, limit: 5, timeoutMs: 30 })).reason).toBe('timeout')
    const controller = new AbortController()
    const aborted = journal.waitFor({ afterSeq: 0, filter: {}, limit: 5, timeoutMs: 5_000, signal: controller.signal })
    controller.abort()
    expect((await aborted).reason).toBe('aborted')
    let wake = () => {}
    const interrupted = journal.waitFor({ afterSeq: 0, filter: {}, limit: 5, timeoutMs: 5_000, interrupt: (fn) => { wake = fn; return () => {} } })
    wake()
    expect((await interrupted).reason).toBe('interrupted')
  })

  it('reports progress at its interval while it waits, until the timeout', async () => {
    // Fake timers: on real ones, one late tick (a busy worker) pushes the next
    // interval past the timeout, and the count would measure the machine's load.
    vi.useFakeTimers()
    try {
      const { journal } = setup({ now: () => Date.now() })
      const progress: number[] = []
      const waiting = journal.waitFor({ afterSeq: 0, filter: {}, limit: 5, timeoutMs: 70, onProgress: (ms) => progress.push(ms), progressEveryMs: 20 })
      await vi.advanceTimersByTimeAsync(70)
      expect(await waiting).toMatchObject({ reason: 'timeout', events: [], waitedMs: 70 })
      expect(progress).toEqual([20, 40, 60])
    } finally {
      vi.useRealTimers()
    }
  })

  it('answers at once when matching rows already follow the cursor', async () => {
    const { journal } = setup()
    journal.ingest(completed('j1'))
    const outcome = await journal.waitFor({ afterSeq: 0, filter: { match: 'settled' }, limit: 5, timeoutMs: 5_000 })
    expect(outcome).toMatchObject({ reason: 'event', waitedMs: 0 })
  })

  it('resumes a cursor across a restart of the process and database', () => {
    const { db, journal } = setup()
    journal.ingest(started('j1'))
    journal.ingest(asked('j1'))
    const epoch = journal.epoch()
    const cursor = journal.read(0, {}, 10).cursorSeq
    journal.close()
    const image = db.serialize()
    db.close()

    const reopened = new Database(image)
    const { journal: after } = setup({ db: reopened })
    expect(after.epoch()).toBe(epoch)
    // The same state after restart is not a new transition (the last row is re-read).
    after.ingest(asked('j1'))
    after.ingest(completed('j1'))
    const page = after.read(cursor, {}, 10)
    expect(page.events.map((e) => [e.seq, e.status, e.prevStatus])).toEqual([[3, 'completed', 'paused']])
  })

  it('applies age, row cap and compaction, keeping decisions and the latest state of each ref', () => {
    let clock = Date.parse('2026-11-01T00:00:00Z')
    const { db, journal } = setup({ now: () => clock })
    const store = createSqliteJournalStore(db)
    journal.record([draft(1, { refId: 'old', status: 'running' })])
    journal.flush()
    clock += 8 * 24 * 3600_000
    journal.record([
      draft(2, { refId: 'a', status: 'queued' }), draft(3, { refId: 'a', status: 'running' }),
      draft(4, { refId: 'a', status: 'running', hold: 'question', attention: 'question' }),
      draft(5, { refId: 'a', status: 'completed', settled: true }),
      draft(6, { refId: 'b', status: 'running' }),
    ])
    journal.flush()
    clock += 2 * 24 * 3600_000
    const deleted = store.compact({ maxAgeMs: 7 * 24 * 3600_000, maxRows: 1000, compactAfterMs: 24 * 3600_000 }, clock)
    expect(deleted).toBe(3) // the 8-day-old row, a:queued, a:running
    expect(journal.read(0, {}, 50).events.map((e) => `${e.refId}:${e.status}:${e.hold ?? ''}`)).toEqual(['a:running:question', 'a:completed:', 'b:running:'])
    expect(store.compact({ maxAgeMs: 30 * 24 * 3600_000, maxRows: 2, compactAfterMs: 24 * 3600_000 }, clock)).toBe(1)
    expect(journal.bounds()).toEqual({ head: 6, oldest: 5 })
    // seq never goes back after deletions.
    journal.record([draft(7, { refId: 'c' })])
    journal.flush()
    expect(journal.bounds().head).toBe(7)
  })

  it('survives a closed database without throwing into the broadcast loop', () => {
    const { db, journal } = setup()
    db.close()
    expect(() => { journal.ingest(started('j1')); journal.flush() }).not.toThrow()
  })

  it('shares one journal per database through the runtime registry', () => {
    const db = new Database(':memory:')
    open.push(db)
    const bus = new MobileEventBus()
    const journal = eventJournalFor(db, bus)
    expect(eventJournalFor(db)).toBe(journal)
    bus.publish(started('j1') as never)
    expect(journal.read(0, {}, 5).events).toHaveLength(1)
    stopEventJournal(db)
    bus.publish(started('j2') as never)
    expect(eventJournalFor(db).read(0, {}, 5).events).toHaveLength(1)
    stopEventJournal(db)
  })

  it('stays cheap at 100 projects and 10k runs (200k rows)', () => {
    const { db, journal } = setup()
    const store = createSqliteJournalStore(db)
    const t0 = performance.now()
    for (let batch = 0; batch < 20; batch++) {
      journal.record(Array.from({ length: 10_000 }, (_, i) => draft(batch * 10_000 + i, { refId: `r${(batch * 10_000 + i) % 10_000}`, status: `s${batch}` })))
      journal.flush()
    }
    const ingestMs = performance.now() - t0
    const head = journal.bounds().head
    expect(head).toBe(200_000)

    const time = (fn: () => unknown) => { const s = performance.now(); fn(); return performance.now() - s }
    const reads = {
      refsAfterCursor: time(() => journal.read(head - 50_000, { refs: [{ kind: 'run', id: 'r42' }, { kind: 'run', id: 'r4242' }], match: 'settled' }, 8)),
      projectTail: time(() => journal.tail({ projectId: 'p42' }, 25)),
      attentionAfterCursor: time(() => journal.read(head - 1_000, { match: 'attention' }, 25)),
      attentionTail: time(() => journal.tail({ match: 'attention' }, 25)),
      latestOf20: time(() => journal.latest(Array.from({ length: 20 }, (_, i) => ({ kind: 'run', id: `r${i * 13}` })))),
    }
    const compactMs = time(() => store.compact({ maxAgeMs: 7 * 24 * 3600_000, maxRows: 200_000, compactAfterMs: -1 }, Date.now()))
    console.log(`[events-journal] ingest 200k rows ${ingestMs.toFixed(0)} ms; reads (ms) ${JSON.stringify(Object.fromEntries(Object.entries(reads).map(([k, v]) => [k, Number(v.toFixed(2))])))}; compaction ${compactMs.toFixed(0)} ms`)
    for (const ms of Object.values(reads)) expect(ms).toBeLessThan(50)
    // Compaction leaves the latest row of each of the 10k refs plus the attention rows.
    const left = (db.prepare('SELECT COUNT(*) AS n FROM events_journal').get() as { n: number }).n
    expect(left).toBeLessThan(60_000)
  }, 60_000)
})
