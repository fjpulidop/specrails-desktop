import type { ProjectionOp } from '../../agent-sessions'
import { meterUsage, recordBilledIn, recordTurnCostIn, usageSize, type CostLedger, type PlanStepRef } from './mission-cost'

type ClosedTurnOp = Extract<ProjectionOp, { kind: 'turn.closed' }>
type MeteredOp = Extract<ProjectionOp, { kind: 'subagent.metered' }>
type BilledOp = Extract<ProjectionOp, { kind: 'subagent.billed' }>

/** The conversation's configured provider and model (a turn's fallback when Core names neither). */
export interface ConversationModel {
  provider: string
  model: string | null
}

/** Runs one attribution write; live projection wraps it in a savepoint (`attributeSafely`). */
export type AttributionGuard = (label: string, write: () => void) => void

const direct: AttributionGuard = (_label, write) => write()

/**
 * The accounting side of one Core session's projection: what a turn cost and
 * who spent it, from the projection operations of its journal. The missions
 * projector feeds it live (SQLite ledger); the cost rebuild replays the journal
 * into it (memory ledger). One implementation, so both derive the same rows.
 *
 * Main-thread provider requests are counted per open turn: one for the answer
 * plus one per tool round (a tool starting after the previous round finished).
 */
export class SessionCostProjection {
  private readonly requests = new Map<string, { count: number; inRound: boolean }>()

  constructor(private readonly ledger: CostLedger, private readonly guard: AttributionGuard = direct) {}

  turnOpened(turnId: string): void {
    this.requests.set(turnId, { count: 1, inRound: false })
  }

  /** A tool starting after the previous round finished is a new provider request of the turn. */
  toolSeen(turnId: string, phase: string): void {
    const requests = this.requests.get(turnId)
    if (!requests) return
    if (phase === 'started' && !requests.inRound) { requests.count += 1; requests.inRound = true }
    else if (phase !== 'started') requests.inRound = false
  }

  /**
   * Every Core turn (user or background): its reported cost and the sub-agents'
   * shares of it. `conversation` null: the conversation is gone, nothing is
   * recorded. `invocationId`: the turn's ledger row when its id is known.
   */
  turnClosed(op: ClosedTurnOp, seq: number, conversation: ConversationModel | null, invocationId: string | null): void {
    const requests = this.requests.get(op.turnId)
    this.requests.delete(op.turnId)
    if (!conversation) return
    const provider = op.driver ?? conversation.provider
    this.guard('turn cost', () => recordTurnCostIn(this.ledger, {
      turnId: op.turnId,
      seq,
      origin: op.origin,
      status: op.status,
      provider,
      fallbackModel: provider === conversation.provider ? conversation.model : null,
      usage: op.usage,
      context: op.context,
      apiCalls: requests?.count ?? null,
      startedAt: op.startedAt,
      completedAt: op.at,
      invocationId,
    }))
  }

  /** A sub-agent's first launch: the plan step in progress then (null: none). */
  subagentLaunched(subagentId: string, step: PlanStepRef | null): void {
    this.guard('plan step', () => { if (step) this.ledger.setPlanStep(subagentId, step) })
  }

  subagentMetered(op: Pick<MeteredOp, 'subagentId' | 'usage' | 'seq'>): void {
    this.guard('sub-agent usage', () => meterUsage(this.ledger, op))
  }

  /** A delegated sub-agent's own provider-billed usage, recorded once per journal seq. */
  subagentBilled(op: Pick<BilledOp, 'subagentId' | 'seq' | 'driver' | 'model' | 'usage' | 'at'>): void {
    this.guard('delegated sub-agent', () => recordBilledIn(this.ledger, {
      subagentId: op.subagentId, seq: op.seq, provider: op.driver, model: op.model, costUsd: op.usage.costUsd, estimated: op.usage.costEstimated, at: op.at,
      tokens: usageSize(op.usage),
    }))
  }

  /** A closed session runs nothing more: open turns are forgotten. */
  sessionClosed(): void {
    this.requests.clear()
  }
}
