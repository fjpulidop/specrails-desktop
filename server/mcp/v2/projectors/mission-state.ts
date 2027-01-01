import { parseSchedulePlan } from '../../../modules/schedule'
import { parseWorkspacePlan } from '../../../modules/workspace-setup'
import type { CanonicalStatus } from '../core/status-map'
import type { DecisionStateInput, HoldDraft, OfferDraft } from '../core/decision-state'
import type { Ref } from '../core/refs'
import { providerName } from '../core/text'

/**
 * Pure projectors of a mission (agent conversation) into the v2 decision
 * state. They read only what the app itself shows: the cards an agent message
 * carries (```options chips, the ```workspace-plan and ```schedule-plan cards) and the app-authored
 * system rows (usage-limit, session summaries, what the delivery supervisor
 * healed), decided by the persisted `agent_messages.intents`. The Spec a
 * mission defines or builds is read and changed through `specrails_specs`;
 * here it is only named. No clock, no IO.
 */

type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown) => typeof value === 'string' ? value : ''
const str = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

const TOOL = 'specrails_missions'

// ── Fences ──────────────────────────────────────────────────────────────────

function fences(content: string, tag: string): unknown[] {
  if (!content.includes('```' + tag)) return []
  const re = new RegExp('```' + tag + '[^\\S\\n]*\\n([\\s\\S]*?)\\n[^\\S\\n]*```', 'g')
  const out: unknown[] = []
  let match: RegExpExecArray | null
  while ((match = re.exec(content)) !== null) {
    try { out.push(JSON.parse(match[1])) } catch { /* unreadable block: the app shows it as unreadable too */ }
  }
  return out
}

/** ```options chips (2–8 short replies), the last block of the message. */
export function parseOptions(content: string): string[] | null {
  const blocks = fences(content, 'options')
  const last = blocks[blocks.length - 1]
  if (!Array.isArray(last)) return null
  const items = last.filter((item): item is string => typeof item === 'string' && !!item.trim()).map((item) => item.trim().slice(0, 200))
  return items.length >= 2 ? items.slice(0, 8) : null
}

// ── Cards ───────────────────────────────────────────────────────────────────

type CardKind = 'options' | 'workspace-plan' | 'schedule-plan' | 'usage-limit' | 'session-summary' | 'session-handoff'
  // Quiet rows: what the delivery supervisor healed; in older histories, a mission that continued on its own (or capped).
  | 'mission-healed' | 'mission-auto-continue'

/** One card of a mission, as the app renders it. `pending` cards wait for the person. */
export interface MissionCard {
  /** `<messageId>:<kind>:<index>` (card_decide takes it). */
  id: string
  kind: CardKind
  messageId: string
  pending: boolean
  /** The persisted decision (launched / dismissed / accepted…) or the row's own state. */
  decided?: string
  /** Decisions card_decide accepts while pending. */
  decisions?: string[]
  /** Short machine facts (no third-party prose except where `untrusted` says so). */
  data: Row
  at: string
}

export interface MessageLike {
  id: string
  role: string
  content: string
  intents?: Array<{ kind: string; proposalIndex: number; status: string; config?: Row }>
  created_at: string
  /** The names of its files, pictures too. */
  files?: string[]
}

const cardId = (messageId: string, kind: CardKind, index: number) => `${messageId}:${kind}:${index}`

export function parseCardId(id: unknown): { messageId: string; kind: CardKind; index: number } | null {
  if (typeof id !== 'string') return null
  const match = /^(.+):([a-z_-]+):(\d+)$/.exec(id)
  if (!match) return null
  return { messageId: match[1], kind: match[2] as CardKind, index: Number(match[3]) }
}

function systemCard(message: MessageLike): MissionCard | null {
  let row: Row
  try { row = record(JSON.parse(message.content)) } catch { return null }
  const kind = text(row.kind) as CardKind
  const base = { id: cardId(message.id, kind, 0), kind, messageId: message.id, at: text(row.at) || message.created_at }
  switch (kind) {
    case 'usage-limit':
      return { ...base, pending: false, data: pick(row, ['provider', 'resumeAt', 'message']) }
    case 'session-summary':
      return { ...base, pending: false, data: pick(row, ['summary', 'language']) }
    // A renewed session's handoff: what its next session starts from.
    case 'session-handoff':
      return { ...base, pending: false, data: pick(row, ['reason', 'source', 'contextPercent', 'providerSession', 'handoff']) }
    case 'mission-healed':
      return { ...base, pending: false, data: pick(row, ['action', 'detail']) }
    case 'mission-auto-continue':
      return { ...base, pending: false, data: pick(row, ['status', 'reason', 'stoppedAt', 'attempt', 'max']) }
    default:
      return null
  }
}

function pick(row: Row, keys: string[]): Row {
  return Object.fromEntries(keys.filter((key) => row[key] !== undefined && row[key] !== null).map((key) => [key, row[key]]))
}

/** What is kept in the database has no zone: it is UTC. */
const timeOf = (at: string): number => Date.parse(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`)

/**
 * Every card of the transcript, oldest first. `busy`: a turn is running, so the
 * newest message's chips (options, readings) are not answerable yet, exactly
 * like the app (newest card only, not mid-turn). `answeredAt`: when the person last
 * decided by another way (they agreed on the card, or delivered it): what was asked
 * before is asked no more. System rows re-posted in
 * place keep only their latest copy per dedupe identity.
 */
export function projectCards(messages: readonly MessageLike[], options: { busy: boolean; provider?: string; answeredAt?: string | null }): MissionCard[] {
  const cards: MissionCard[] = []
  const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
  for (const message of messages) {
    if (message.role === 'system') {
      const card = systemCard(message)
      if (card) cards.push(card)
      continue
    }
    if (message.role !== 'assistant') continue
    const content = message.content ?? ''
    const newest = message.id === lastAssistant?.id && !options.busy
    const decided = (kind: string, index: number) => (message.intents ?? []).find((intent) => intent.kind === kind && intent.proposalIndex === index)
    const opts = parseOptions(content), asks = newest && !(options.answeredAt && timeOf(message.created_at) < timeOf(options.answeredAt))
    if (opts) cards.push({ id: cardId(message.id, 'options', 0), kind: 'options', messageId: message.id, pending: asks, ...(asks ? { decisions: opts.map((_, i) => String(i)) } : {}), data: { options: opts }, at: message.created_at })
    fences(content, 'workspace-plan').forEach((raw, index) => {
      const parsed = parseWorkspacePlan(raw)
      if (!parsed.ok) return
      const plan = parsed.plan
      const intent = decided('workspace-plan', index)
      cards.push({
        id: cardId(message.id, 'workspace-plan', index), kind: 'workspace-plan', messageId: message.id, pending: !intent,
        ...(intent ? { decided: intent.status } : { decisions: ['approve', 'dismiss'] }),
        data: {
          project: plan.project,
          repositories: plan.repositories.map((repository, at) => ({ index: at, name: repository.name, ...(repository.url ? { url: repository.url } : {}), ...(repository.path ? { path: repository.path } : {}), ...(repository.create ? { new: true } : {}), ...(repository.why ? { why: repository.why } : {}) })),
          ...(plan.specId ? { specId: plan.specId } : {}),
          ...(plan.reason ? { reason: plan.reason } : {}),
          ...(intent?.config ? { result: pick(intent.config, ['projectId', 'projectName', 'created', 'repositories']) } : {}),
        },
        at: message.created_at,
      })
    })
    fences(content, 'schedule-plan').forEach((raw, index) => {
      const plan = parseSchedulePlan(raw), intent = decided('schedule-plan', index)
      if (!plan) return
      const { specs, said, reason, ...limits } = plan
      cards.push({
        id: cardId(message.id, 'schedule-plan', index), kind: 'schedule-plan', messageId: message.id, pending: !intent, ...(intent ? { decided: intent.status } : { decisions: ['approve', 'dismiss'] }),
        data: {
          specs: specs.map(({ project, what }) => `${'spec' in what ? 'spec' : 'chain'}:${project ? `${project}/` : ''}${'spec' in what ? what.spec : what.chain}`), ...said, ...limits, ...(reason ? { reason } : {}),
          ...(intent?.config ? { result: pick(intent.config, ['groupId', 'startsAt', 'computer']) } : {}),
        },
        at: message.created_at,
      })
    })
  }
  return cards
}

/** The text a decision sends as the person's reply (an option chip). */
export function replyFor(card: MissionCard, decision: string): string | null {
  if (card.kind === 'options') {
    const options = card.data.options as string[]
    const index = /^\d+$/.test(decision) ? Number(decision) : options.findIndex((option) => option === decision)
    return options[index] ?? null
  }
  return null
}

// ── Mission state ───────────────────────────────────────────────────────────

/** What holds the mission's input (the delivery supervisor's view, `supervisor.hold` of the mission route). */
export interface MissionDeliveryHoldFacts {
  kind: 'input_waiting' | 'behind_agent_turn' | 'stuck'
  since: string | null
  queued?: number
}

export interface MissionFacts {
  ref: Ref
  conversationId: string
  updatedAt: string
  archived: boolean
  /** A Desktop turn runs (or is being prepared). */
  busy: boolean
  /** The agent runs a turn it started on its own (a sub-agent result, its CLI's continuation): input is queued or steered into it. */
  agentTurn?: boolean
  /** Why the input waits while the mission works (null: nothing holds it). */
  deliveryHold?: MissionDeliveryHoldFacts | null
  queued: number
  cards: readonly MissionCard[]
  /** Scheduled continue at a usage-limit reset (manager.limitContinueAt). */
  limitContinueAt: string | null
  /** The newest usage-limit row when nothing ran after it. */
  limit: { resumeAt: string | null; provider: string | null; at: string } | null
  /** The mission waits for its provider's network (mission-network-wait.ts); null: it does not. */
  networkWait?: { mode: 'auto' | 'retry_once' | 'manual'; paused: boolean; since: string; deadline: string; nextProbeAt: string | null; provider: string; queued: number } | null
  /** It is of a project: what is added while it works reaches the turn that runs (agent-chat-router.ts, `takesWhatIsAdded`). */
  inProject?: boolean
  /** The Spec the mission defines or builds (`specrails_specs(record)` reads it), when it has one. `mission`: the other one it goes on in, and `chain`: with the whole plan it is a step of. */
  spec?: { ref: Ref; state: string; mission?: Ref; chain?: Ref } | null
  /** What that Spec, or the plan it defined, waits for from the person, as the inbox has it: their yes, an answer, their word to deliver. */
  waits?: DecisionStateInput | null
  /** Another of the person's computers has it (agents/runtime/mission-home.ts): here it is only read, until it is continued here. */
  elsewhere?: { computer: string; workingSince: string | null; coming: boolean } | null
}

/** What another computer has: nothing is said in it nor decided from here, only going on with it here, and what any computer may do. */
function projectElsewhereMission(facts: MissionFacts, { computer, workingSince, coming }: NonNullable<MissionFacts['elsewhere']>): DecisionStateInput {
  const offers: OfferDraft[] = [
    ...(coming ? [] : [{ id: 'continue_here', labelKey: 'missions.offer.continue_here', labelParams: { computer }, call: { tool: 'specrails_projects', args: { action: 'profiles', ref: facts.ref, options: { op: 'continue_mission' } } } }]),
    ...(facts.archived ? [{ id: 'unarchive', labelKey: 'missions.offer.unarchive', call: { tool: TOOL, args: { action: 'unarchive', ref: facts.ref } } }] : []),
    ...specOffer(facts),
  ]
  return {
    status: workingSince ? 'running' : coming ? 'waiting' : 'succeeded',
    hold: { kind: 'elsewhere', code: 'mission', reasonKey: coming ? 'missions.hold.coming' : workingSince ? 'missions.hold.elsewhere_working' : 'missions.hold.elsewhere', params: { computer, since: workingSince ?? '' }, since: workingSince },
    offers, recommended: null,
    versionFacts: { u: facts.updatedAt, e: computer, w: workingSince, c: coming, s: facts.spec?.state ?? null },
  }
}

/** The mission's Spec: what it says, what stands between it and a delivery. */
const specOffer = ({ spec }: MissionFacts): OfferDraft[] => spec ? [{ id: 'spec', labelKey: 'missions.offer.spec_get', call: { tool: 'specrails_specs', args: { action: 'record', ref: spec.ref, options: { op: 'state' } } } }] : []

/**
 * What a mission can do now. Pending cards come first (the person's
 * decisions), then the limit continue, then the ordinary conversation moves.
 */
export function projectMissionState(input: MissionFacts): DecisionStateInput {
  if (input.elsewhere) return projectElsewhereMission(input, input.elsewhere)
  // The agent's own turn is work in flight too: Stop stops it, new input queues or steers into it.
  const facts = { ...input, busy: input.busy || input.agentTurn === true }
  const offers: OfferDraft[] = []
  const self = (action: string, extra: Row = {}) => ({ tool: TOOL, args: { action, ref: facts.ref, ...extra } })
  let recommended: string | null = null
  const pending = facts.cards.filter((card) => card.pending)
  for (const card of pending) {
    const short = card.id
    switch (card.kind) {
      case 'options':
        (card.data.options as string[]).forEach((option, index) => offers.push({ id: `option.${index}`, labelKey: 'missions.offer.option', labelParams: { option }, call: self('card_decide', { cardId: short, decision: String(index) }) }))
        break
      case 'workspace-plan':
        offers.push({ id: `workspace.${short}`, labelKey: 'missions.offer.workspace_approve', call: self('card_decide', { cardId: short, decision: 'approve' }) })
        offers.push({ id: `dismiss.${short}`, labelKey: 'missions.offer.dismiss_card', call: self('card_decide', { cardId: short, decision: 'dismiss' }) })
        recommended ??= `workspace.${short}`
        break
      case 'schedule-plan':
        offers.push({ id: `schedule.${short}`, labelKey: 'missions.offer.schedule_approve', call: self('card_decide', { cardId: short, decision: 'approve' }) })
        offers.push({ id: `dismiss.${short}`, labelKey: 'missions.offer.dismiss_card', call: self('card_decide', { cardId: short, decision: 'dismiss' }) })
        recommended ??= `schedule.${short}`
        break
    }
  }
  // Waiting for the network: continue now, pause or wait again, or stop waiting (held messages then go).
  const network = !facts.busy && !facts.archived ? facts.networkWait ?? null : null
  if (network) {
    const asks = network.mode === 'manual' || network.paused
    offers.push({ id: 'network.resume', labelKey: 'missions.offer.network_resume', call: self('network_wait', { options: { op: 'resume' } }) })
    if (asks) offers.push({ id: 'network.wait', labelKey: 'missions.offer.network_wait', call: self('network_wait', { options: { op: 'wait' } }) })
    else offers.push({ id: 'network.pause', labelKey: 'missions.offer.network_pause', call: self('network_wait', { options: { op: 'pause' } }) })
    offers.push({ id: 'network.cancel', labelKey: 'missions.offer.network_cancel', call: self('network_wait', { options: { op: 'cancel' } }) })
    if (asks && !recommended) recommended = 'network.resume'
  }
  if (facts.limit && !facts.busy) {
    if (facts.limitContinueAt) offers.push({ id: 'limit.cancel', labelKey: 'missions.offer.limit_cancel', call: self('limit_continue', { options: { at: null } }) })
    else if (facts.limit.resumeAt) offers.push({ id: 'limit.continue', labelKey: 'missions.offer.limit_continue', labelParams: { at: facts.limit.resumeAt }, call: self('limit_continue', { options: { at: facts.limit.resumeAt } }) })
  }
  // With nobody at work in it and nothing else in the way, it waits for what its Spec waits for.
  const waits = facts.busy || facts.archived || network || facts.limit || pending.length ? null : facts.waits ?? null
  if (waits) {
    offers.push(...waits.offers.filter(({ id }) => id !== 'open'))
    recommended = waits.recommended ?? null
  }
  if (facts.archived) {
    offers.push({ id: 'unarchive', labelKey: 'missions.offer.unarchive', call: self('unarchive') })
  } else {
    if (facts.busy) offers.push({ id: 'abort', labelKey: 'missions.offer.abort', call: self('abort') })
    // In a mission of a project, new input reaches the running turn at its next tool boundary (nothing is cut), as the
    // app's composer does; one without a project queues it.
    if (facts.busy && facts.inProject) offers.push({ id: 'send', labelKey: 'missions.offer.steer', call: self('send', { options: { deliveryMode: 'steer' } }), needs: ['message'] })
    else offers.push({ id: 'send', labelKey: facts.busy || network ? 'missions.offer.queue' : 'missions.offer.send', call: self('send'), needs: ['message'] })
  }
  offers.push(...specOffer(facts))

  const needsYou = pending.length > 0 && !facts.busy
  const status: CanonicalStatus = facts.busy ? 'running'
    : network ? (network.mode === 'manual' ? 'blocked' : network.paused ? 'paused' : 'waiting')
      : facts.limit && !facts.limitContinueAt ? 'blocked' : needsYou ? 'needs_you' : facts.limitContinueAt ? 'waiting' : waits ? waits.status : 'succeeded'
  let hold: HoldDraft | null = null
  if (network) hold = {
    kind: 'network',
    reasonKey: network.mode === 'manual' ? 'missions.hold.network_lost' : network.paused ? 'missions.hold.network_paused' : 'missions.hold.network_wait',
    params: { provider: providerName(network.provider), at: network.nextProbeAt ?? '', until: network.deadline, count: network.queued },
    since: network.since,
    ...(network.mode !== 'manual' && !network.paused ? { resumeAt: network.nextProbeAt } : {}),
  }
  else if (!facts.busy && facts.limit) hold = facts.limitContinueAt
    ? { kind: 'quota', reasonKey: 'missions.hold.limit_scheduled', params: { at: facts.limitContinueAt }, since: facts.limit.at, resumeAt: facts.limitContinueAt }
    : { kind: 'quota', reasonKey: facts.limit.resumeAt ? 'core.hold.provider_limit_until' : 'core.hold.provider_limit', params: { at: facts.limit.resumeAt ?? '' }, since: facts.limit.at, resumeAt: facts.limit.resumeAt }
  else if (needsYou) hold = { kind: 'question', reasonKey: 'missions.hold.cards', params: { count: pending.length }, since: pending[0].at }
  else if (waits) hold = waits.hold ?? null
  else if (facts.busy && facts.deliveryHold) hold = { kind: 'input', code: facts.deliveryHold.kind, reasonKey: DELIVERY_HOLD_KEYS[facts.deliveryHold.kind], params: { count: facts.deliveryHold.queued ?? facts.queued }, since: facts.deliveryHold.since }
  return {
    status,
    ...(facts.busy ? { phase: `${input.busy ? 'turn' : 'agent turn'}${facts.queued ? ` · ${facts.queued} queued` : ''}` } : {}),
    hold,
    offers,
    recommended,
    versionFacts: { u: facts.updatedAt, q: facts.queued, c: pending.map((card) => card.id), l: facts.limitContinueAt, a: input.agentTurn === true, h: facts.deliveryHold?.kind ?? null, n: network ? `${network.mode}:${network.paused}` : null, s: facts.spec?.state ?? null, ...(waits ? { w: waits.versionFacts } : {}) },
  }
}

/** The sentence of each delivery hold (`supervisor.hold.kind` of the mission route). */
const DELIVERY_HOLD_KEYS: Record<MissionDeliveryHoldFacts['kind'], string> = {
  input_waiting: 'missions.hold.input_waiting',
  behind_agent_turn: 'missions.hold.behind_agent_turn',
  stuck: 'missions.hold.input_stuck',
}

/** The newest usage-limit row that no later assistant reply superseded. */
export function openLimit(messages: readonly MessageLike[]): MissionFacts['limit'] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role === 'assistant') return null
    if (message.role !== 'system') continue
    let row: Row
    try { row = record(JSON.parse(message.content)) } catch { continue }
    if (row.kind === 'usage-limit') return { resumeAt: str(row.resumeAt), provider: str(row.provider), at: text(row.at) || message.created_at }
  }
  return null
}
