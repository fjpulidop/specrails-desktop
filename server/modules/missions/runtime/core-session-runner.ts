import { randomUUID } from 'node:crypto'

import { safeProviderSessionId } from '../../../providers/session-id'
import {
  isSessionRequestError,
  sessionEnvOf,
  withoutError,
  type McpServerSpec,
  type SessionEvent,
  type SessionEventEnvelope,
  type SessionHostClient,
  type SessionPolicyInput,
  type TurnFailure,
  type Usage,
} from '../../agent-sessions'
import type { InvocationResult } from '../../execution/runtime/spawn-lifecycle'
import type { LiveInputSink, LiveSessionHooks } from '../../../providers/live-session-types'

/** AdapterEvent `other` type carrying Core's per-turn context measurement. */
export const CORE_CONTEXT_USAGE_EVENT = 'core-context-usage'
import type { AdapterEvent, NormalisedResult, PromptRange } from '../../../providers/types'
import { promptRangeOf } from './mission-context-usage'

/** Stop/close for a turn that runs inside a resident Core session (no child process). */
export interface TurnHandle {
  /** Stops it: the turn that runs, or the one its message has not had yet. `keepSent`: what was written after it, and no turn has read, goes on. */
  interrupt(options?: { keepSent?: boolean }): Promise<void>
  /** Where the turn is now: the mission supervisor reads it (Core runners only). */
  probe?(): CoreTurnProbe
  /**
   * The supervisor found the turn held while Core runs nothing for it: deliver
   * an input still parked behind a deferred update now, or settle a turn Core
   * already finished (or never started). Never throws.
   */
  heal?(): Promise<CoreTurnHeal>
}

/**
 * - `opening`: opening/resuming the Core session and aligning its configuration.
 * - `awaiting-prompt`: Core deferred the new system prompt; the input waits (bounded).
 * - `sending`: `session.send` is in flight.
 * - `accepted`: Core journaled the input (receipt `received`); its turn has not started.
 * - `running`: Core started the input's turn.
 * - `settled`: the runner finished.
 */
type CoreTurnStage = 'opening' | 'awaiting-prompt' | 'sending' | 'accepted' | 'running' | 'settled'

export interface CoreTurnProbe {
  stage: CoreTurnStage
  /** Epoch ms the turn entered `stage`. */
  stageSince: number
  /** The Core input id of the turn's own message. */
  inputId: string
  turnId: string | null
  coreSessionId: string
}

/**
 * - `released`: a parked input was sent now.
 * - `settled`: Core had finished (or closed) the turn; the runner settled it.
 * - `running`: Core is running the turn (or another turn ahead of it): nothing to heal.
 * - `waiting`: nothing reached Core yet, or Core could not be read: try again later.
 * - `stranded`: Core holds the input without running any turn; the runner settled with an error.
 */
export type CoreTurnHeal = 'released' | 'settled' | 'running' | 'waiting' | 'stranded'

/** How long a turn waits for Core to apply a deferred system prompt before it sends anyway. */
const DEFERRED_PROMPT_GRACE_MS = 2_500

export interface CoreSessionTurnContext {
  /** Core session id; missions use the conversation id (one session per conversation). */
  sessionId: string
  /** Host client for the conversation's scope (already initialized). */
  client: SessionHostClient
  /** Core driver id (the provider id; Core lists it in `initialize`). */
  driver: string
  policy: SessionPolicyInput
  mcpServers: McpServerSpec[]
  /** Provider session to continue when the Core session does not exist yet (pre-Core missions). */
  legacyProviderSessionRef?: string | null
  /** A new session generation (provider switch / closed session): the turn must seed it with the conversation history. */
  freshSession?: boolean
  /** A build turn that goes on in the provider session in which the mission defined the Spec (`legacyProviderSessionRef`). */
  goesOn?: boolean
  /** How full the session's context was after its last measured turn (absent: nothing measured, or a new session). */
  contextTokens?: number | null
  metadata?: Record<string, unknown>
  /** Codex mission cwd identity. Null means the shared operator cwd. */
  operatorProjectId?: string | null
  /** Appended to the system prompt (e.g. how to delegate sub-agents in this mission). */
  systemPromptAddendum?: string
  /** The host takes `env` on `session.open` (`sessionEnv`): the turn's ports reach the provider process. */
  sessionEnv?: boolean
  /** The host can give a session a new session of its provider (`sessionFreshProvider`). */
  freshProvider?: boolean
  /** How mid-turn user input reaches the running turn by default (`steer`: at the
   * next tool boundary, nothing is cut). `interrupt` (Core flowSessions) cuts the
   * turn and runs the input next; an input marked `interrupt` (the person chose
   * Interrupt) always does. The runner follows the correction's turn, and what
   * it reports is of that one: the projection counts the one that was cut. */
  inputDelivery?: 'steer' | 'interrupt'
  /** How long a stop waits for Core to end the turn before it is asked where that is, and then once more before it is told that nobody knows. */
  interruptGraceMs?: number
  /** How long the input waits for a deferred system prompt before it is sent anyway (default {@link DEFERRED_PROMPT_GRACE_MS}). */
  promptGraceMs?: number
  /** Warnings (default console.warn). */
  log?: (line: string) => void
  /**
   * The runner settled without Core's completion of its input (Core moved on,
   * its host stopped, a stop went unconfirmed, the supervisor healed it). If Core still runs or
   * later runs that input, the end of its turn must be projected (and its spend counted) by the
   * session projection instead: nobody follows it any more. `isStopped`: the person stopped it, and
   * if it begins it has to be stopped then.
   */
  onReleased?: (inputId: string, state: { isStopped: boolean }) => void
  onHandle?: (handle: TurnHandle | null) => void
  /** What the person wrote cut the turn, and has one of its own since then. */
  onNextTurn?: (startedAt: string) => void
}

/** A stop that Core never confirms must not leave the mission busy forever. */
const DEFAULT_INTERRUPT_GRACE_MS = 10_000

/** `errorCode` of a turn that was stopped and nobody could say that it was: Core does not answer, or what it was told to stop goes on. */
export const STOP_UNCONFIRMED = 'stop_unconfirmed'

/** What Core says a stop found: the turn that ran and (contract 6.1) the messages it stops as soon as theirs begins. An older Core forgets those. */
export interface StopFound { turnId?: string | null; inputIds?: string[] }

/** Instructions that end the idle process of a session, like any other change of them; its next turn sends its own again. */
const STOPPED_BEFORE_IT_BEGAN = 'This message was stopped before its turn began.'

/** The Core session cannot take this turn: opened by another driver, or closed. Nothing was sent. */
class SessionDriverMismatchError extends Error {
  readonly code: 'session_driver_mismatch' | 'session_closed'
  constructor(sessionId: string, actual: string | null, expected: string) {
    super(actual ? `Core session ${sessionId} runs on ${actual}, not ${expected}` : `Session ${sessionId} is closed`)
    this.name = 'SessionDriverMismatchError'
    this.code = actual ? 'session_driver_mismatch' : 'session_closed'
  }
}

/** Core binds the cwd at open and can only change it in a new generation. */
class SessionCwdMismatchError extends Error {
  readonly code = 'session_cwd_mismatch'
  constructor() { super('The Codex mission operator directory changed') }
}

/**
 * The complete session policy sent to Core (`session.update` replaces policy as a whole).
 * MCP servers go in one deterministic order (Specrails first, then by name) whatever
 * order their sources listed them in (settings, plugins, the provider's own config):
 * the same set is the same policy, so Core never restarts the provider for a reorder
 * and the provider's tool definitions keep their place in its prompt cache.
 */
export function sessionPolicyFor(context: Pick<CoreSessionTurnContext, 'policy' | 'mcpServers'>): SessionPolicyInput {
  return { ...context.policy, mcp: { servers: inStableOrder(context.mcpServers), inheritUserScope: context.policy.mcp?.inheritUserScope ?? false } }
}

function inStableOrder(servers: readonly McpServerSpec[]): McpServerSpec[] {
  const rank = (server: McpServerSpec) => server.name === 'specrails' ? 0 : 1
  return [...servers].sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** InvocationResult plus Core's normalized per-turn usage (already a delta). */
export interface CoreInvocationResult extends InvocationResult {
  usage?: NormalisedResult
  /** The Core session turn that settled this user turn (anchors its sub-agents). */
  coreTurnId?: string
  /** A Core error a host can explain to the user (e.g. `policy_unenforceable`). */
  errorCode?: string
  /** When Core started that turn (`turn.started` at), which may be later than the send when it queued the input. */
  coreTurnStartedAt?: string
  /** The last turn of this input that Core said was over, whose `usage` this is. None: Core has not said it, and it is counted when it does. */
  closedTurnId?: string
  /** Why it failed, as Core types it. */
  failure?: TurnFailure
}

function toNormalised(usage: Usage | undefined, prompts: PromptRange | null): NormalisedResult | undefined {
  if (!usage) return undefined
  const result: NormalisedResult = {}
  if (usage.inputTokens !== null) result.tokens_in = usage.inputTokens
  if (usage.outputTokens !== null) result.tokens_out = usage.outputTokens
  if (usage.cacheReadTokens !== null) result.tokens_cache_read = usage.cacheReadTokens
  if (usage.cacheWriteTokens !== null) result.tokens_cache_create = usage.cacheWriteTokens
  if (prompts) result.prompt_range = prompts
  // Only billed cost is "native"; Core estimates are re-derived by Desktop's rate cards.
  if (usage.costUsd !== null && !usage.costEstimated) result.total_cost_usd = usage.costUsd
  if (usage.model) result.model = usage.model
  return result
}

/**
 * Runs one mission user turn inside the conversation's resident Core session,
 * honouring the existing live-session runner contract (Liskov substitution for
 * nativeLiveSessionRunner / runAiCliInvocation): the mission manager's queue,
 * steering, receipts, checkpoints and settlement work unchanged. The turn ends
 * when Core completes THIS turn; the session, its sub-agents and the provider
 * process stay alive in Core. Background activity is projected elsewhere.
 *
 * The input is never parked behind configuration: when Core defers a new
 * system prompt (a turn or sub-agents are running), the runner waits at most
 * `promptGraceMs` and then sends anyway; Core applies the prompt at its next
 * idle point. The receipt moves to `received` once Core journals the input.
 */
export function createCoreSessionRunner(context: CoreSessionTurnContext): (hooks: LiveSessionHooks) => Promise<CoreInvocationResult> {
  return async (hooks) => {
    const { client, sessionId } = context
    const opts = hooks.buildOpts
    const log = context.log ?? ((line: string) => console.warn(line))
    const events: AdapterEvent[] = []
    const emit = (event: AdapterEvent) => { events.push(event); hooks.onEvent?.(event) }
    const inputId = `in_${randomUUID()}`
    let turnId: string | null = null
    let turnStartedAt: string | null = null
    let streamed = ''
    let providerRef: string | null = null
    let initialAccepted = false
    // Core started this turn's input: from here on, a session that leaves the
    // `turn` phase (or closes) without completing our turn means it is over.
    let inputStarted = false
    let sendStarted = false, isSendAnswered = false
    let closedTurnId: string | null = null
    let graceTimer: ReturnType<typeof setTimeout> | null = null
    let settled = false
    let lastSeq = 0
    let pendingPrompt: { text: string; resolve: () => void } | undefined
    let releasePrompt: (() => void) | null = null
    let stage: CoreTurnStage = 'opening'
    let stageSince = Date.now()
    const setStage = (next: CoreTurnStage) => { if (stage === next || stage === 'settled') return; stage = next; stageSince = Date.now() }
    // Mid-turn input waits for this turn to start: it belongs inside it.
    let resolveTurnOpen!: () => void
    const turnOpen = new Promise<void>((resolve) => { resolveTurnOpen = resolve })
    // Interrupt delivery: inputs sent to cut the running turn, and whether the
    // cut turn ended so the runner now follows the correction's turn. After a stop,
    // also what the running turn has not read: it would have a turn of its own.
    const pendingInterrupts = new Set<string>()
    /** What this runner sent, and what of it no turn has read yet. */
    const sent = new Set([inputId]), unread = new Set([inputId])
    /** What the person stopped, of what was sent. */
    const stopped = new Set<string>()
    /** The turns Core was told to stop, and the messages it said it stops by itself when theirs begins. */
    const toldTurns = new Set<string>(), keptByCore = new Set<string>()
    /** The messages of the turn that is followed. */
    let turnInputs: readonly string[] = [inputId]
    let isTelling = false
    /** The turn that was stopped, while what it had not read has one of its own, which is no other for the person. */
    let cut: { turnId: string; startedAt: string | null } | null = null
    let awaitingCorrection = false
    /** How full the context was before the turn that is followed, and how long the prompts of that turn were. */
    let contextBefore = context.contextTokens
    let prompts: PromptRange | null = null
    const unsubscribers: Array<() => void> = []
    let resolveDone!: (value: CoreInvocationResult) => void
    const done = new Promise<CoreInvocationResult>((resolve) => { resolveDone = resolve })
    const finish = (code: number | null, extra: { error?: string; errorCode?: string; usage?: Usage; failure?: TurnFailure } = {}) => {
      if (settled) return
      settled = true
      stage = 'settled'
      stageSince = Date.now()
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null }
      releasePrompt = null
      resolveTurnOpen()
      context.onHandle?.(null)
      for (const unsubscribe of unsubscribers.splice(0)) unsubscribe()
      // One that waited for another turn, which never began.
      turnId ??= closedTurnId
      // Whatever Core still does with what was sent is the projection's to tell: all of it when it has not said that the
      // turn is over; else the message that arrived when the turn was ending, which gets one of its own.
      if (sendStarted) for (const id of turnId && turnId === closedTurnId ? unread : sent) {
        try { context.onReleased?.(id, { isStopped: stopped.has(id) }) } catch { /* projection hand-over is best-effort */ }
      }
      if (cut) { turnId = closedTurnId = cut.turnId; turnStartedAt = cut.startedAt }
      if (extra.error) emit({ kind: 'error', message: extra.error })
      const usage = toNormalised(extra.usage, prompts)
      resolveDone({ code, timedOut: false, spawnFailed: false, events, lastResultEvent: null, sessionId: providerRef ?? opts?.sessionId ?? null, stderrTail: '', child: null, ...(usage ? { usage } : {}), ...(turnId ? { coreTurnId: turnId } : {}), ...(turnStartedAt ? { coreTurnStartedAt: turnStartedAt } : {}), ...(closedTurnId ? { closedTurnId } : {}), ...(extra.errorCode ? { errorCode: extra.errorCode } : {}), ...(extra.failure ? { failure: extra.failure } : {}) })
    }
    /** No turn takes what was sent: the person stopped it, or it could not be. */
    const endUnread = (why: { error: string; errorCode?: string; failure?: TurnFailure }) => stopped.size > 0 ? finish(null) : finish(1, why)
    /** That the provider could not be given it, heard before the answer to the send, which says why. */
    let undelivered = null as (() => void) | null
    /** Core journaled the input: it can no longer be lost (receipt `received`). */
    const accepted = () => {
      if (stage === 'sending') setStage('accepted')
      if (initialAccepted) return
      initialAccepted = true
      hooks.onInitialInputAccepted?.()
    }
    /** Tells Core to stop. One of before contract 6.1 forgets it for a turn that has not begun: it is told again when that begins. */
    const tellToStop = async (): Promise<void> => {
      if (isTelling) return
      const running = turnId
      isTelling = true
      const found = await client.request<StopFound | null>('session.interrupt', { sessionId }).catch(() => null)
      isTelling = false
      if (running) toldTurns.add(running)
      if (found?.turnId) toldTurns.add(found.turnId)
      for (const id of found?.inputIds ?? []) keptByCore.add(id)
      if (goesOnUntold()) return tellToStop()
    }
    const goesOnUntold = () => stopped.size > 0 && !settled && turnId !== null && !toldTurns.has(turnId) && !turnInputs.every((id) => keptByCore.has(id))
    /**
     * Core ends what it is told to, and with its process what does not end in a few seconds. When that takes longer it is
     * asked where it is, and what has not begun is ended there; only after that, once more, nobody knows and it is what is said.
     */
    const watchStop = () => {
      const graceMs = context.interruptGraceMs ?? DEFAULT_INTERRUPT_GRACE_MS
      const after = (then: () => void) => { graceTimer = setTimeout(then, graceMs); graceTimer.unref?.() }
      after(() => {
        after(() => finish(null, { errorCode: STOP_UNCONFIRMED }))
        void insistOnStop().catch(() => undefined)
      })
    }
    const insistOnStop = async (): Promise<void> => {
      // What the journal says first, so that an end that was not heard still wins.
      await catchUp()
      if (settled) return
      const snapshot = await client.request<CoreSnapshotView | null>('session.snapshot', { sessionId })
      if (settled || !snapshot?.inputs) return
      const isLeft = [inputId, ...pendingInterrupts].some((id) => ['accepted', 'queued', 'started'].includes(snapshot.inputs?.[id]?.state ?? ''))
      if (snapshot.status === 'closed' || (!isLeft && (!snapshot.openTurn || snapshot.openTurn.turnId !== turnId))) return finish(null)
      if (snapshot.openTurn) return tellToStop()
      // It has not begun, and an older Core ends that only with the process it was given to. The session goes on with another one.
      await client.request('session.update', { sessionId, systemPrompt: STOPPED_BEFORE_IT_BEGAN })
      await catchUp()
    }
    const started = (id: string | undefined) => {
      inputStarted = true
      if (id && !turnId) turnId = id
      setStage('running')
      resolveTurnOpen()
    }

    const apply = (envelope: SessionEventEnvelope) => {
      if (envelope.sessionId !== sessionId || envelope.seq <= lastSeq) return
      lastSeq = envelope.seq
      follow(envelope.event)
      if (goesOnUntold()) void tellToStop()
    }
    const follow = (event: SessionEvent) => {
      switch (event.type) {
        case 'session.provider-ref':
          providerRef = event.providerSessionRef
          emit({ kind: 'session-started', sessionId: event.providerSessionRef })
          return
        case 'input.accepted':
          if (event.inputId === inputId) accepted()
          return
        case 'input.state':
          if (event.state !== 'queued') unread.delete(event.inputId)
          if (pendingInterrupts.has(event.inputId)) {
            const isRead = event.state === 'started' && turnId !== null && event.turnId === turnId
            if (!isRead && event.state !== 'rejected' && event.state !== 'interrupted') return
            pendingInterrupts.delete(event.inputId)
            if (awaitingCorrection && pendingInterrupts.size === 0) endUnread({ error: `The agent did not take the correction (${event.reason ?? event.state}).` })
            return
          }
          if (event.inputId !== inputId) return
          if (event.state === 'queued' || event.state === 'started') accepted()
          if (event.state === 'started' || event.state === 'completed') {
            // Core may fold the input into a turn this runner did not see start (e.g. a continuation).
            started(!awaitingCorrection ? event.turnId : undefined)
          }
          if ((event.state === 'rejected' || event.state === 'interrupted') && !turnId && !awaitingCorrection) {
            const { state, reason } = event
            // Core of before contract 6.1 says no more of a program that ended before it had a turn.
            const failure = event.failure ?? (reason === 'crashed' || reason === 'delivery_failed' ? { kind: 'not_started' as const } : undefined)
            const end = (): void => endUnread({ error: `The agent did not start this turn (${reason ?? state}).`, ...(failure ? { failure } : {}) })
            if (reason === 'delivery_failed' && !isSendAnswered) undelivered = end
            else end()
          } else if (event.state === 'completed') settleOrphaned()
          return
        case 'session.updated':
          // The pending change settled: applied with our prompt, or (Core 5.23) nothing is left to
          // apply (`superseded`) or never will be (`dropped`). An unrelated `applied` does not count.
          if (!pendingPrompt) return
          if ((event.outcome === 'applied' && event.changes.systemPrompt === pendingPrompt.text) || event.outcome === 'superseded' || event.outcome === 'dropped') pendingPrompt.resolve()
          return
        case 'session.phase':
          if (event.phase !== 'turn' && inputStarted) settleOrphaned()
          return
        case 'session.closed':
          settleOrphaned({ closed: event.reason })
          return
        case 'turn.started':
          for (const id of event.inputIds) unread.delete(id)
          if (event.inputIds.includes(inputId)) { turnId = event.turnId; turnInputs = event.inputIds; turnStartedAt = event.at; started(event.turnId) }
          else if (awaitingCorrection && event.inputIds.some((id) => pendingInterrupts.has(id))) {
            // Follow the correction's turn: its output continues this user turn.
            for (const id of event.inputIds) pendingInterrupts.delete(id)
            awaitingCorrection = false
            turnId = event.turnId
            turnInputs = event.inputIds
            turnStartedAt = event.at
            streamed = ''
            if (!cut) context.onNextTurn?.(event.at)
          }
          return
        case 'turn.output':
          if (event.turnId !== turnId || event.channel !== 'text') return
          streamed += event.delta
          emit({ kind: 'text-delta', text: event.delta })
          return
        case 'turn.tool':
          if (event.turnId !== turnId) return
          // `input`: the whole input, for the transcript's tool row and diff (bounded at the broadcast).
          if (event.phase === 'started') emit({ kind: 'tool-use', name: event.name, toolUseId: event.toolUseId, inputPreview: event.input === undefined ? '' : JSON.stringify(event.input).slice(0, 1000), ...(event.input !== undefined ? { input: event.input } : {}) })
          else emit({ kind: 'tool-result', toolUseId: event.toolUseId, outputPreview: (event.output ?? '').slice(0, 4000), ...(event.isError ? { isError: true } : {}) })
          return
        case 'turn.image':
          if (event.turnId !== turnId) return
          emit({ kind: 'image', imageId: event.imageId, path: event.path, mimeType: event.mimeType })
          return
        case 'turn.completed': {
          if (event.turnId !== turnId) return
          closedTurnId = turnId
          // Core's measurement of the provider context (the mission's context ring reads it).
          if (event.context) emit({ kind: 'other', type: CORE_CONTEXT_USAGE_EVENT, raw: { ...event.context } })
          prompts = promptRangeOf(contextBefore, event.context)
          contextBefore = event.context?.usedTokens ?? contextBefore
          if (pendingInterrupts.size > 0) {
            // Cut by (or finished before) a correction: wait for the correction's turn.
            if (event.status === 'completed' && event.text.startsWith(streamed) && event.text.length > streamed.length) emit({ kind: 'text-delta', text: event.text.slice(streamed.length) })
            if (stopped.size > 0) cut ??= { turnId: event.turnId, startedAt: turnStartedAt }
            turnId = null
            awaitingCorrection = true
            // Stopped, it waits only for what has no turn yet, which Core is told of now.
            if (stopped.size > 0) void tellToStop()
            return
          }
          // Core's text is authoritative; emit whatever live deltas missed (e.g. after a lag).
          const said = withoutError(event.text, event.error)
          if (said.startsWith(streamed) && said.length > streamed.length) emit({ kind: 'text-delta', text: said.slice(streamed.length) })
          if (event.status === 'completed') finish(0, { usage: event.usage })
          else if (event.status === 'stopped') finish(null, { usage: event.usage })
          else finish(1, { usage: event.usage, error: event.error ?? `The agent turn ${event.status}.`, ...(event.failure ? { failure: event.failure } : {}) })
          return
        }
        default:
          return
      }
    }

    /** Fill gaps from the journal so the turn's completion is never missed. */
    let catchingUp: Promise<void> | null = null
    const catchUp = async () => {
      if (catchingUp) return catchingUp
      catchingUp = (async () => {
        for (;;) {
          const page = await client.request<{ events: SessionEventEnvelope[]; hasMore: boolean }>('session.events', { sessionId, afterSeq: lastSeq, limit: 500 })
          page.events.forEach(apply)
          if (!page.hasMore || settled) return
        }
      })().finally(() => { catchingUp = null })
      return catchingUp
    }

    /**
     * Core says the session is no longer running our turn (idle/background
     * phase, input completed, session closed), yet
     * no `turn.completed` settled it. Read the journal once more so a late
     * completion still wins, then settle instead of holding the mission busy
     * forever. That is of the turn it was said of: a correction (Intent
     * interrupt) still on its way, or begun while the journal was read, goes on.
     */
    function settleOrphaned(cause: { closed?: string; healed?: boolean } = {}) {
      if (settled) return
      const said = turnId
      void catchUp().catch(() => undefined).then(() => {
        if (settled) return
        if (!cause.closed && !cause.healed && (pendingInterrupts.size > 0 || turnId !== said)) return
        if (stopped.size > 0) finish(null)
        else if (cause.closed) finish(1, { error: `The agent session closed before the turn finished (${cause.closed}).` })
        else finish(0)
      })
    }

    const handle: TurnHandle = {
      interrupt: async ({ keepSent = false } = {}) => {
        if (settled) return
        // Nothing reached Core yet: stop without sending the input.
        if (!sendStarted) { finish(null); return }
        const isFirst = stopped.size === 0
        for (const id of keepSent ? [...turnInputs, ...pendingInterrupts] : sent) stopped.add(id)
        for (const id of unread) if (id !== inputId && stopped.has(id)) pendingInterrupts.add(id)
        if (!isFirst) return
        watchStop()
        await tellToStop()
      },
      probe: () => ({ stage, stageSince, inputId, turnId, coreSessionId: sessionId }),
      heal: async () => {
        if (settled) return 'settled'
        if (releasePrompt) { releasePrompt(); return 'released' }
        if (!sendStarted || stage === 'sending') return 'waiting'
        await catchUp().catch(() => undefined)
        if (settled) return 'settled'
        let snapshot: CoreSnapshotView | null = null
        try { snapshot = await client.request<CoreSnapshotView>('session.snapshot', { sessionId }) } catch { return 'waiting' }
        if (settled) return 'settled'
        if (!snapshot || typeof snapshot !== 'object') return 'waiting'
        const open = snapshot.openTurn ?? null
        const ours = !!open && (open.turnId === turnId || (Array.isArray(open.inputIds) && open.inputIds.includes(inputId)))
        if (ours) return 'running'
        const input = snapshot.inputs?.[inputId]
        if (snapshot.status === 'closed') { settleOrphaned({ closed: snapshot.closedReason ?? 'closed' }); return 'settled' }
        if (input && (input.state === 'completed' || input.state === 'rejected' || input.state === 'interrupted') || (inputStarted && !ours)) {
          settleOrphaned({ healed: true })
          return 'settled'
        }
        // Another turn runs ahead of ours (Core queues the input behind it): not stuck.
        if (open) return 'running'
        // Core runs no turn yet holds our input (or lost it): release the mission.
        finish(1, { error: 'The agent session held this message without starting it. Specrails released the mission; send it again if it still matters.', errorCode: 'input_stranded' })
        return 'stranded'
      },
    }
    context.onHandle?.(handle)
    // Mid-turn input is accepted from now on; it is delivered inside this turn once it runs.
    hooks.onInputReady?.(createSteerSink(client, sessionId, {
      ready: () => Promise.race([turnOpen.then(() => !settled), done.then(() => false)]),
      open: () => !settled && stopped.size === 0 && (turnId !== null || awaitingCorrection),
      delivery: context.inputDelivery ?? 'steer',
      pendingInterrupts,
      onSend: (id) => { sent.add(id); unread.add(id) },
    }))

    unsubscribers.push(
      client.onEvent((envelope) => {
        if (envelope.sessionId !== sessionId || settled) return
        if (envelope.seq > lastSeq + 1 && lastSeq > 0) void catchUp().catch(() => undefined)
        else apply(envelope)
      }),
      client.onLagged((id) => { if (id === sessionId) void catchUp().catch(() => undefined) }),
    )
    // Registered last: a closed client calls back synchronously.
    unsubscribers.push(client.onClose((reason) => finish(1, { error: `The session host stopped: ${reason}` })))

    try {
      // Open or resume the conversation's Core session, then align its configuration.
      const systemPrompt = opts?.systemPrompt !== undefined || context.systemPromptAddendum
        ? [opts?.systemPrompt, context.systemPromptAddendum].filter(Boolean).join('\n\n')
        : undefined
      const config = { model: opts?.model, ...(opts?.reasoning_effort ? { effort: String(opts.reasoning_effort) } : {}), policy: sessionPolicyFor(context) }
      let snapshot: { lastSeq?: number; driver?: string; status?: string; phase?: string; systemPrompt?: string | null; providerSessionRef?: string | null; turnCount?: number; process?: { alive?: boolean } }
      try {
        snapshot = (await client.request<{ snapshot: typeof snapshot }>('session.open', { resume: { sessionId } })).snapshot
        if (settled) return done
        // A Core session keeps the driver it was opened with: never send this
        // turn (and this provider's model) to another provider's session.
        if (snapshot?.driver && snapshot.driver !== context.driver) {
          throw new SessionDriverMismatchError(sessionId, snapshot.driver, context.driver)
        }
        if (snapshot?.status === 'closed') throw new SessionDriverMismatchError(sessionId, null, context.driver)
        if (context.operatorProjectId !== undefined) {
          // Core keeps the cwd in its journal. The persisted opening metadata
          // identifies it after a Desktop or Core restart, too.
          const { sessions } = await client.request<{ sessions: Array<{ sessionId: string; metadata?: { operatorProjectId?: string | null } }> }>('session.list')
          const openedFor = sessions.find((session) => session.sessionId === sessionId)?.metadata?.operatorProjectId ?? null
          if (openedFor !== context.operatorProjectId) throw new SessionCwdMismatchError()
        }
        lastSeq = Math.max(lastSeq, snapshot.lastSeq ?? 0)
        // Clearing must also override a prompt still deferred by a busy session.
        const changePrompt = systemPrompt !== undefined && (systemPrompt !== '' || !!snapshot.systemPrompt || snapshot.phase === 'background' || snapshot.phase === 'turn')
        // The snapshot shows the applied prompt and may already match while another update is pending.
        let promptApplied = false
        const waitForPrompt = changePrompt
          ? new Promise<void>((resolve) => { pendingPrompt = { text: systemPrompt, resolve: () => { promptApplied = true; resolve() } } })
          : undefined
        // Codex writes a thread down with its first turn. The app closed before there was one: it does not have the thread any more, and would refuse to go on in it for ever.
        const isNeverUsed = !!context.freshProvider && snapshot.turnCount === 0 && snapshot.process?.alive === false && !!snapshot.providerSessionRef && !context.legacyProviderSessionRef
        const update = await client.request<{ outcome?: 'applied' | 'deferred' }>('session.update', { sessionId, ...config, ...(changePrompt ? { systemPrompt } : {}), ...(isNeverUsed ? { providerSession: 'fresh' } : {}) })
        if (settled) return done
        if (update?.outcome === 'deferred' && waitForPrompt) {
          // A running turn or sub-agent defers the new prompt until Core is idle,
          // which can take hours. Give it a short grace, then send the input
          // anyway: Core applies the prompt at its next idle point.
          setStage('awaiting-prompt')
          await catchUp()
          if (!settled && !promptApplied) {
            let timer: ReturnType<typeof setTimeout> | undefined
            const outcome = await Promise.race([
              waitForPrompt.then(() => 'applied' as const),
              new Promise<'grace'>((resolve) => { timer = setTimeout(() => resolve('grace'), context.promptGraceMs ?? DEFERRED_PROMPT_GRACE_MS); timer.unref?.() }),
              new Promise<'released'>((resolve) => { releasePrompt = () => resolve('released') }),
              done.then(() => 'settled' as const),
            ])
            if (timer) clearTimeout(timer)
            releasePrompt = null
            if (settled) return done
            if (outcome !== 'applied') log(`[agent-chat] Core deferred the system prompt of ${sessionId} (a turn or sub-agents are running); sending the input anyway (${outcome === 'released' ? 'released by the mission supervisor' : 'after the grace period'}); Core applies the prompt at its next idle point`)
          }
          if (settled) return done
        }
        pendingPrompt = undefined
      } catch (error) {
        if (error instanceof SessionDriverMismatchError || error instanceof SessionCwdMismatchError) throw error
        if (!isSessionRequestError(error, 'session_not_found')) throw error
        // A Spec's checkout has its own block of ports: the agent and what it starts there use them.
        const env = context.sessionEnv ? sessionEnvOf(hooks.env) : undefined
        snapshot = (await client.request<{ snapshot: { lastSeq: number } }>('session.open', {
          sessionId,
          driver: context.driver,
          cwd: hooks.cwd,
          ...config,
          ...(env ? { env } : {}),
          ...(systemPrompt ? { systemPrompt } : {}),
          ...(context.legacyProviderSessionRef ? { providerSessionRef: safeProviderSessionId(context.legacyProviderSessionRef, context.driver) } : {}),
          ...(context.metadata || context.operatorProjectId !== undefined ? {
            metadata: { ...context.metadata, ...(context.operatorProjectId !== undefined ? { operatorProjectId: context.operatorProjectId } : {}) },
          } : {}),
        })).snapshot
      }
      lastSeq = Math.max(lastSeq, snapshot.lastSeq ?? 0)
      if (settled) return done

      sendStarted = true
      setStage('sending')
      await client.request('session.send', {
        sessionId,
        input: {
          inputId,
          text: opts?.prompt ?? '',
          delivery: 'queue',
          ...(opts?.imagePaths?.length ? { attachments: opts.imagePaths.map((path) => ({ kind: 'image', path })) } : {}),
        },
      })
      isSendAnswered = true
      // A successful send means Core journaled `input.accepted`.
      if (!settled) accepted()
      undelivered?.()
      await catchUp()
    } catch (error) {
      const answer = isSessionRequestError(error) ? error : null
      const errorCode = answer?.code || (error instanceof SessionDriverMismatchError || error instanceof SessionCwdMismatchError ? error.code : undefined)
      const failure = (answer?.detail?.failure as TurnFailure | undefined) ?? (undelivered ? { kind: 'not_started' as const } : undefined)
      endUnread({ error: error instanceof Error ? error.message : String(error), ...(errorCode ? { errorCode } : {}), ...(failure ? { failure } : {}) })
    }
    return done
  }
}

/** The parts of Core's `session.snapshot` the supervisor heal reads (tolerant: older Cores may omit any). */
interface CoreSnapshotView {
  status?: string
  phase?: string
  closedReason?: string | null
  openTurn?: { turnId?: string; inputIds?: string[] } | null
  inputs?: Record<string, { state?: string } | undefined>
}

/**
 * Native steering into the running turn of the resident session: at the next
 * tool boundary (`steer`), or cutting the turn when the person chose Interrupt
 * (or the session's default delivery is `interrupt`).
 */
function createSteerSink(client: SessionHostClient, sessionId: string, options: { ready: () => Promise<boolean>; open: () => boolean; delivery: 'steer' | 'interrupt'; pendingInterrupts: Set<string>; onSend: (inputId: string) => void }): LiveInputSink {
  const { pendingInterrupts } = options
  return {
    acceptedReceipt: 'received',
    ready: options.ready,
    async send(input, onAccepted) {
      if (!options.open()) return false
      const delivery = input.interrupt ? 'interrupt' : options.delivery
      // Registered before the request: Core may cut the turn before it answers.
      // Never `session.interrupt` first — the delivery itself cuts the turn.
      if (delivery === 'interrupt') pendingInterrupts.add(input.id)
      options.onSend(input.id)
      try {
        await client.request('session.send', {
          sessionId,
          input: { inputId: input.id, text: input.text, delivery, ...(input.imagePaths?.length ? { attachments: input.imagePaths.map((path) => ({ kind: 'image', path })) } : {}) },
        })
      } catch (error) {
        pendingInterrupts.delete(input.id)
        throw error
      }
      // Core journals the input before it reaches the provider: it will never be replayed.
      onAccepted?.()
      return true
    },
  }
}
