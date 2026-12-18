import { PROJECTION_SNAPSHOT_VERSION, initialProjection, reduceEnvelope, restorableProjection, type ProjectionOp, type ProjectionState } from '../domain/projection'
import type { SessionEventEnvelope } from '../domain/protocol'
import type { ProjectionSink, SessionHostClient, SyncWorkTimer } from '../ports'

const PAGE = 500
/** Events applied since the last snapshot before the state is saved again. */
export const SNAPSHOT_EVERY_EVENTS = 2_000
/** A detaching pump saves its state when at least this many events are not in a snapshot yet. */
const SNAPSHOT_ON_DETACH_EVENTS = 100

/**
 * Receives the operations of each committed event. `state` is the pump's live
 * projection (updated in place): read it during the call, do not keep it.
 */
export type PumpListener = (sessionId: string, ops: ProjectionOp[], state: ProjectionState) => void

/**
 * Applies one Core session's committed events to a surface sink exactly once
 * and in order. Duplicates are ignored, gaps are filled from the host's
 * journal (`session.events`), and `attach` rebuilds the in-memory projection
 * by replaying up to the sink's cursor without re-applying anything.
 *
 * Long sessions: the projection is updated in place (no copy of every
 * sub-agent per event), and a sink that keeps snapshots lets `attach` start
 * from the newest saved state instead of the journal's first event. A missing,
 * incompatible or too-new snapshot falls back to the full replay.
 */
export class SessionEventPump {
  private state: ProjectionState
  private chain: Promise<void> = Promise.resolve()
  private detached = false
  /** `lastSeq` of the newest saved (or restored) snapshot. */
  private snapshotSeq = 0

  constructor(
    readonly sessionId: string,
    private readonly client: SessionHostClient,
    private readonly sink: ProjectionSink,
    private readonly listener: PumpListener = () => {},
    /** Measures each page replayed and each live event committed (event-loop attribution). */
    private readonly timed: SyncWorkTimer = (_label, work) => work(),
  ) {
    this.state = initialProjection(sessionId)
  }

  get projection(): ProjectionState {
    return this.state
  }

  /**
   * Rebuild state up to the sink cursor (from the newest usable snapshot, else
   * from the journal's start), then apply everything after it.
   */
  attach(): Promise<void> {
    return this.enqueue(async () => {
      const cursor = this.sink.cursor(this.sessionId)
      this.state = this.restore(cursor) ?? initialProjection(this.sessionId)
      this.snapshotSeq = this.state.lastSeq
      await this.fetchFrom(this.state.lastSeq, cursor)
      await this.fetchFrom(this.state.lastSeq)
      if (this.state.lastSeq > this.snapshotSeq) this.saveSnapshot()
    })
  }

  /** A live notification. */
  push(envelope: SessionEventEnvelope): Promise<void> {
    if (envelope.sessionId !== this.sessionId) return Promise.resolve()
    return this.enqueue(async () => {
      const result = reduceEnvelope(this.state, envelope, { inPlace: true })
      if (result.status === 'duplicate') return
      if (result.status === 'gap') { await this.fetchFrom(this.state.lastSeq); return }
      this.timed('agent session event', () => this.commit(envelope.seq, result))
    })
  }

  /** The host dropped queued notifications; catch up from the journal. */
  catchUp(): Promise<void> {
    return this.enqueue(() => this.fetchFrom(this.state.lastSeq))
  }

  /** Stop applying events; the state reached is saved for the next attach when it is worth it. */
  detach(): void {
    if (this.detached) return
    this.detached = true
    if (this.state.lastSeq - this.snapshotSeq >= SNAPSHOT_ON_DETACH_EVENTS) this.saveSnapshot()
  }

  private restore(cursor: number): ProjectionState | null {
    if (!this.sink.loadSnapshot || cursor <= 0) return null
    try {
      return restorableProjection(this.sink.loadSnapshot(this.sessionId), this.sessionId, cursor)
    } catch {
      return null // unreadable: replay instead
    }
  }

  /** Best effort: a failed save only means a longer replay next time. */
  private saveSnapshot(): void {
    if (!this.sink.saveSnapshot) return
    try {
      this.sink.saveSnapshot(this.sessionId, { version: PROJECTION_SNAPSHOT_VERSION, state: this.state })
      this.snapshotSeq = this.state.lastSeq
    } catch (error) {
      console.warn(`[agent-sessions] projection snapshot of ${this.sessionId} not saved: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Page through the journal; events up to `rebuildUntil` only rebuild state. */
  private async fetchFrom(afterSeq: number, rebuildUntil = 0): Promise<void> {
    let cursor = afterSeq
    for (;;) {
      if (this.detached) return
      if (rebuildUntil > 0 && cursor >= rebuildUntil) return
      const page = await this.client.request<{ events: SessionEventEnvelope[]; hasMore: boolean }>('session.events', { sessionId: this.sessionId, afterSeq: cursor, limit: PAGE })
      const reached = this.timed('agent session replay', () => {
        for (const envelope of page.events) {
          const result = reduceEnvelope(this.state, envelope, { inPlace: true })
          if (result.status !== 'applied') continue
          if (envelope.seq <= rebuildUntil) this.state = result.state
          else this.commit(envelope.seq, result)
          cursor = envelope.seq
          if (rebuildUntil > 0 && cursor >= rebuildUntil) return true
        }
        return false
      })
      if (reached || !page.hasMore || page.events.length === 0) return
    }
  }

  private commit(seq: number, { state, ops, revert }: { state: ProjectionState; ops: ProjectionOp[]; revert?: () => void }): void {
    // The sink owns the transaction (ops + cursor); state advances only after it
    // committed. On failure the sub-agent writes are undone: the retry applies
    // the event exactly as this attempt did.
    try {
      this.sink.apply(this.sessionId, seq, ops)
    } catch (error) {
      revert?.()
      throw error
    }
    this.state = state
    if (ops.length > 0) this.listener(this.sessionId, ops, state)
    if (seq - this.snapshotSeq >= SNAPSHOT_EVERY_EVENTS) this.saveSnapshot()
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.chain.then(task)
    this.chain = run.catch(() => undefined)
    return run
  }
}
