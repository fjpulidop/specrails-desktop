import { journalCreated, journals, openJournalMission, recordJournalAction, type JournalHandle, type JournalPatch, type JournalSessionState, type JournalTarget } from './mission-journal'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult, ServerNotification } from '@modelcontextprotocol/sdk/types.js'
import { z, type ZodRawShape } from 'zod'
import type { ProjectRow } from '../../../desktop-db'
import type { WsMessage } from '../../../types'
import { TIER_VALUE_KEY, tierRefusalMessage, type McpTier } from '../../mcp-tiers'
import { agentCallSignal, verifyAgentCapability } from '../../agent-capability'
import { AGENT_CAPABILITY_HEADER } from '../../../modules/missions/runtime/agent-tier'
import { acknowledgeAgentInputsRead, acknowledgeAgentSteering, onAgentSteering, runWithAgentSteering } from '../../../modules/missions/runtime/agent-steering'
import { getAgentConversation } from '../../../modules/agents/runtime/agent-store'
import { whyNotAskedFor } from '../../../person-words'
import { actionEnum } from '../../tools/actions'
import { ALONE_DESTRUCTIVE_REFUSAL, ALWAYS_LOAD_META_KEY, getActiveProject, needsPersonYes, recordMissionMcpAction, toolTierAllowed, type McpToolContext, type McpToolSpec, type ToolHandlerExtra } from '../../tools/types'
import { shortHash } from './canonical'
import { askPerson, bindingArgs, carriesSecret, confirmationLedger, conversationConfirmationKey, readConfirmInClient, readConfirmThreshold, type ConfirmationLedger, type Preview, type VerifyFailure } from './confirm'
import { askChoice, askOf, compactChoices, hasDecision, menuOtherOf, readChoicesInClient, withField, type ChoicePoint } from './choices'
import { buildDecisionState, confirmNeeded, type ActionPolicy, type ConfirmClass, type DecisionState, type DecisionStateInput, type PolicyLookup } from './decision-state'
import { PreviewOutdated, V2ToolError, V2_OUTPUT_SCHEMA, failure, isV2Result, success, toCallToolResult, type TextMode, type V2Envelope } from './envelope'
import { resolveNamedRef } from './named-refs'
import { explainOwnership } from './ownership-refusals'
import { freeTextOf, hasMessage, resolveLang, translator, type Lang, type Translate } from './lang'
import { requireProjectRow, resolveTarget, type RefKind, type Target } from './refs'
import { guardSize, viewCap } from './size-guard'
import { spoken, spokenAnswer, type Known } from './spoken'
import { present } from './text'
import { resolveView, type View } from './views'

/**
 * The v2 tool registry. Each tool lives in its own file (`v2/tools/<area>.ts`)
 * and exports a `V2ToolDef`: its final name, description, input fields and an
 * action table. The registry owns everything around a handler, identically for
 * every tool: capability admission, tiers, per-action required fields, language,
 * the confirmation protocol, the envelope, the size guard, activity events and
 * the mission audit. Handlers only map arguments to the domain.
 */

type TierSpec = McpTier | ((args: Record<string, unknown>) => McpTier)
type ConfirmSpec = ConfirmClass | null | ((args: Record<string, unknown>) => ConfirmClass | null)

/** What a confirmable action's preview computes (fresh on every call). */
export interface PreviewInput {
  /** Localized sentence; default: "<label> will run." plus the class sentence. */
  effect?: string
  /** `effect` says all that the yes means: no sentence of its class after it. */
  whole?: true
  refs?: string[]
  /** The entity's `DecisionState.version` (or a hash of what the action depends on). */
  version: string
  /** `costly` actions: forecast upper bound and how many runs start. */
  cost?: { forecastUsd: [number, number] | null; runs: number; /** `similar`: measured on the closest kind of run (launchForecast fallback). */ basis?: 'similar' }
  /** Said to the person in the client's own dialog, never in an answer (as `ChoicePoint.forPerson`). */
  forPerson?: string
  /** What the effect says, by its parts: the Companion draws it as a card. */
  card?: Record<string, unknown>
  /** As things stand the call takes nothing from anybody: it runs without asking, though its action may ask. */
  nothingToAsk?: true
}

export interface V2ActionDef {
  tier: TierSpec
  /** Confirmation class; omitted/null = none. A function decides per call (e.g. `create` mode). */
  confirm?: ConfirmSpec
  /**
   * Only the person's own yes will do, so no confirmToken is given: an agent that reads a text written to
   * deceive it could resend one by itself. Answers where in the app the person can do it instead (localized);
   * null: the usual confirmation. The yes comes in the client's dialog, whatever `mcp_confirm_in_client` says
   * (the chat cannot give this one), or in the phone's own sheet; a live mission asks for a message of theirs.
   */
  ownYes?: (ctx: V2CallContext, args: Record<string, unknown>) => string | null
  /** Every listed field must be present (dots allowed: `options.path`). */
  required?: readonly string[]
  /** At least one must be present. */
  oneOf?: readonly string[]
  /** One line for `specrails_system(help, describe)`. */
  doc?: string
  /**
   * Admits a call the tier rules would refuse or hold for the person's yes, for a narrow case the action owns (e.g. a mission agent
   * acting inside its own active Intent session, which already granted it write in that worktree).
   */
  tierException?: (ctx: V2CallContext, args: Record<string, unknown>) => boolean
  /** Response cap override (o200k tokens), e.g. logs pages. */
  maxTokens?: number
  preview?: (ctx: V2CallContext, args: Record<string, unknown>) => Promise<PreviewInput> | PreviewInput
  /**
   * A decision point: called without the choice (every one of `fields` absent, the other required fields
   * present), the call asks the person in the
   * client's form or returns the choices to the agent (core/choices.ts). `point` returns null when there is
   * nothing to choose (the usual missing-field error then applies).
   */
  choose?: { fields: readonly string[]; point: (ctx: V2CallContext, args: Record<string, unknown>) => Promise<ChoicePoint | null> | ChoicePoint | null }
  /** Absent: the action is a stub and answers `not_implemented`. */
  handler?: (ctx: V2CallContext, args: Record<string, unknown>) => Promise<unknown> | unknown
}

export interface V2ToolDef {
  name: `specrails_${string}`
  title: string
  /** ≤ 2 short sentences; the action enum carries the rest. */
  description: string
  /** Work package that owns this file (docs/internals/mcp-v2.md). */
  owner: string
  /** Every action is read-only (annotation readOnlyHint). */
  readOnly?: boolean
  /** Claude Code loads it up front (`anthropic/alwaysLoad`). */
  alwaysLoad?: boolean
  /** Input fields besides `action` (use F.* from views.ts for the common ones). */
  fields: ZodRawShape
  actions: Record<string, V2ActionDef>
}

export function defineTool<const T extends V2ToolDef>(def: T): T {
  if (!/^specrails_[a-z]+$/.test(def.name)) throw new Error(`v2 tool name "${def.name}" must be specrails_<noun>.`)
  if ('action' in def.fields) throw new Error(`${def.name}: "action" is generated by the registry.`)
  if (!Object.keys(def.actions).length) throw new Error(`${def.name}: no actions.`)
  for (const [action, spec] of Object.entries(def.actions)) {
    if (!/^[a-z][a-z0-9_]*$/.test(action)) throw new Error(`${def.name}: bad action name "${action}".`)
    for (const field of [...(spec.required ?? []), ...(spec.oneOf ?? [])]) {
      const top = field.split('.')[0]
      if (!(top in def.fields)) throw new Error(`${def.name}(${action}) requires unknown field "${field}".`)
    }
    if (def.readOnly && spec.tier !== 'read') throw new Error(`${def.name}(${action}): a readOnly tool has only read actions.`)
  }
  return def
}

// ── Catalog ─────────────────────────────────────────────────────────────────

export interface V2Catalog {
  tools: readonly V2ToolDef[]
  byName: ReadonlyMap<string, V2ToolDef>
  policyFor: PolicyLookup
}

const resolveTier = (tier: TierSpec, args: Record<string, unknown>): McpTier => typeof tier === 'function' ? tier(args) : tier
const resolveConfirm = (confirm: ConfirmSpec | undefined, args: Record<string, unknown>): ConfirmClass | null =>
  typeof confirm === 'function' ? confirm(args) : confirm ?? null

export function createCatalog(tools: readonly V2ToolDef[]): V2Catalog {
  const byName = new Map<string, V2ToolDef>(tools.map((tool) => [tool.name, tool]))
  if (byName.size !== tools.length) throw new Error('Duplicate v2 tool name.')
  const policyFor: PolicyLookup = (tool, action, args): ActionPolicy | null => {
    const spec = byName.get(tool)?.actions[action]
    if (!spec) return null
    return { tier: resolveTier(spec.tier, args), confirm: resolveConfirm(spec.confirm, args) }
  }
  return { tools, byName, policyFor }
}

// ── Wire schema ─────────────────────────────────────────────────────────────

export function fieldValue(args: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), args)
}

/** What people call a provider → its id ("on GPT" is Codex). Exact words only; anything else passes through. */
const PROVIDER_WORDS: Readonly<Record<string, string>> = { gpt: 'codex', openai: 'codex', chatgpt: 'codex', anthropic: 'claude', google: 'gemini' }

/** A provider named by what people call it becomes its id; every other argument passes as sent. */
function normalizeArgs(def: Pick<V2ToolDef, 'fields'>, args: Record<string, unknown>): Record<string, unknown> {
  const word = typeof args.provider === 'string' ? PROVIDER_WORDS[args.provider.trim().toLowerCase()] : undefined
  return 'provider' in def.fields && word ? { ...args, provider: word } : args
}

/** `Needs: get, pause: ref; launch: target; answer: answer|optionId` — one line, grouped by signature. */
function actionNeedsBrief(def: Pick<V2ToolDef, 'actions'>): string | undefined {
  const groups = new Map<string, string[]>()
  for (const [action, spec] of Object.entries(def.actions)) {
    const parts = [...(spec.required ?? []), ...(spec.oneOf?.length ? [spec.oneOf.join('|')] : [])]
    if (!parts.length) continue
    const key = parts.join(', ')
    groups.set(key, [...(groups.get(key) ?? []), action])
  }
  if (!groups.size) return undefined
  return `Needs: ${[...groups].map(([fields, actions]) => `${actions.join(',')}: ${fields}`).join('; ')}`
}

/** The advertised input object: `action` plus the tool's fields. Only `action` is required on the wire; per-action requirements are checked at runtime. */
function wireInput(def: V2ToolDef) {
  const actions = Object.keys(def.actions) as [string, ...string[]]
  const brief = actionNeedsBrief(def)
  const action = actionEnum(actions)
  const fields: Record<string, z.ZodTypeAny> = Object.fromEntries(Object.entries(def.fields as Record<string, z.ZodTypeAny>).map(([name, field]) => [name, field.optional()]))
  return z.object({ action: brief ? action.describe(brief) : action.meta({ description: undefined }), ...fields })
    .loose()
    .meta({ $schema: undefined } as Record<string, unknown>)
}

// ── Call context ────────────────────────────────────────────────────────────

export interface V2SessionState extends JournalSessionState {
  activeProjectId: string | null
  /** Per MCP session; confirmTokens bind to it. */
  sessionKey?: string
  lang?: Lang | null
  /** The first reply already said which language the session answers in. */
  langHinted?: boolean
  /** The client can ask the person inside a call (MCP elicitation, form mode). */
  elicitation?: () => boolean
  /**
   * The response budget of this session, over every action's own: a paired
   * phone renders whole screens (a mission, a run's log, a file) rather than
   * reading them into a model's context, so it is not held to a model's budget.
   */
  responseCapTokens?: number
  /** The paired phone (the Companion app, first-party remote control): it renders whole screens (a bounded mission view, longer logs). */
  companion?: boolean
  /** Which paired phone it is: the app's own routes are told so. */
  device?: string
  /** What the phone calls this computer: the words it shows say its name where the ones read here say "this computer". */
  computer?: () => string
}

/** What a handler receives: the tool context plus the helpers of this call. */
export interface V2CallContext extends McpToolContext {
  sessionState: V2SessionState
  v2: {
    /** Set on an external client's journaled change: amends its MCP log row when its work settles later. */
    journalLater?: (patch: JournalPatch) => void
    tool: string
    action: string
    lang: Lang
    t: Translate
    view: View
    /** Registered projects (app-level read model, no per-project DB opens). */
    projects(): ProjectRow[]
    /** The project of this call (explicit, pin, session default); `ambiguous` + choices when none. */
    project(args: Record<string, unknown>): ProjectRow
    /** The entity of `args.ref` (or a bare id scoped by project). */
    target(args: Record<string, unknown>, defaultKind: RefKind, kinds?: readonly RefKind[]): Target
    /** Builds a DecisionState with this call's language, the catalog's policies and the spend threshold. */
    state(input: DecisionStateInput): DecisionState
    confirmAboveUsd: number
    /** True once the person said yes in the client's own dialog during this call (MCP elicitation), never by a token. */
    confirmedInClient?: boolean
    /** The catalog this call was registered with (help, describe, validate). */
    catalog: V2Catalog
    /** The mission agent's own tool, which the catalog does not have. */
    own: readonly OwnTool[]
    /**
     * Runs another catalog call (an offer's `call`) through its registered
     * callback: the target's own tier, required fields, confirmation protocol
     * and size guard apply, with this call's capability.
     */
    dispatch(call: { tool: string; args: Record<string, unknown> }): Promise<V2Envelope>
    /** `notifications/progress` for the call's `_meta.progressToken`; a no-op when the client sent none. */
    progress(progress: number, total?: number, message?: string): void
  }
}

/** The SDK's request extra, as far as v2 uses it. */
type V2HandlerExtra = ToolHandlerExtra & {
  _meta?: { progressToken?: string | number } & Record<string, unknown>
  sendNotification?: (notification: ServerNotification) => Promise<void>
}

export type V2Callback = (args: Record<string, unknown>, extra?: V2HandlerExtra) => Promise<CallToolResult>

/** The envelope a registered callback answered with. */
function envelopeOfResult(reply: CallToolResult): V2Envelope {
  return reply.structuredContent as unknown as V2Envelope
}

/** A tool that only some sessions have, as far as help tells of it. */
export type OwnTool = Pick<McpToolSpec, 'name' | 'description' | 'inputSchema'>

export interface RegisterOptions {
  catalog: V2Catalog
  own?: readonly OwnTool[]
  textMode?: TextMode
  ledger?: ConfirmationLedger
  /** Resolves `ctx.v2.dispatch` (registerV2Surface: every registered v2 callback). */
  dispatch?: (call: { tool: string; args: Record<string, unknown> }, extra?: V2HandlerExtra) => Promise<CallToolResult>
  /** Overrides `def.alwaysLoad` (an in-app session loads its tools up front). */
  alwaysLoad?: boolean
}

const actionOf = (args: Record<string, unknown>) => typeof args.action === 'string' ? args.action : ''

function annotationsFor(def: V2ToolDef) {
  return def.readOnly ? { readOnlyHint: true, openWorldHint: false } : { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
}

function emitActivity(ctx: McpToolContext, tool: string, action: string, tier: McpTier, title: string): void {
  try {
    ctx.broadcast({ type: 'mcp.activity', tool, action, tier, affectedProjectId: ctx.requestProjectId ?? getActiveProject(ctx), title, at: new Date().toISOString() } as unknown as WsMessage)
  } catch { /* notifications never fail the tool */ }
}

/**
 * A destructive action of a live in-app turn (design: live or alone). The agent asks the person in its
 * reply and ends the turn; the resend runs only with a token bound to this exact call in this conversation
 * and a yes the person wrote after the token was issued (person-words.ts).
 */
export const PERSON_YES_REQUIRED =
  'This is a destructive action on Specrails: it runs only after the person agrees. Ask the person in your reply, in plain words, ' +
  'what it would do (preview.effect), then end your turn. Only if they agree in their next message, resend this exact call with ' +
  'confirm set to confirmToken (the resend field). Do not resend it in this turn, and do not resend it if they decline.'
export const PERSON_YES_MISSING =
  'Refused: the person has not written in this conversation since this confirmation was asked, so there is no yes yet ' +
  '(automatic turns, other agents and what they sent before seeing your question do not count). End your turn asking them what preview.effect says; resend with the same ' +
  'confirm token only after they agree.'
/** Said without a new token: it would be later than their yes, and they would be asked again for what they have already answered. */
export const PERSON_YES_MISCOPIED =
  'The confirm token is incomplete or altered. Resend this exact call with the whole confirmToken you were given when you asked the person, copied ' +
  'exactly (five dot-separated parts, including the last one): do not ask them again. If you do not have it any more, send the call without confirm.'

const STALE_REASON: Record<VerifyFailure, { code: 'stale' | 'confirmation_required'; key: string }> = {
  stale: { code: 'stale', key: 'core.confirm.stale' },
  replayed: { code: 'stale', key: 'core.confirm.replayed' },
  expired: { code: 'stale', key: 'core.confirm.expired' },
  mismatch: { code: 'confirmation_required', key: 'core.confirm.mismatch' },
  malformed: { code: 'confirmation_required', key: 'core.confirm.malformed' },
}

/** Progress beats while a call runs longer than a moment: the action's own words when it has them. */
const BEAT_AFTER_MS = 1500
const BEAT_EVERY_MS = 2000

function heartbeat(callCtx: V2CallContext, tool: string, action: string, t: Translate, label: string): () => void {
  const started = Date.now()
  const key = `core.progress.${tool.replace('specrails_', '')}.${action}`
  const say = () => {
    const seconds = Math.round((Date.now() - started) / 1000)
    callCtx.v2.progress(seconds, undefined, hasMessage(key) ? t(key, { seconds }) : t('core.progress.working', { label, seconds }))
  }
  let interval: ReturnType<typeof setInterval> | null = null
  const first = setTimeout(() => { say(); interval = setInterval(say, BEAT_EVERY_MS) }, BEAT_AFTER_MS)
  return () => { clearTimeout(first); if (interval) clearInterval(interval) }
}

/** The call handler of one v2 tool (exported for tests; `registerV2Tool` wires it to a server). */
export function v2ToolCallback(ctx: McpToolContext, def: V2ToolDef, options: RegisterOptions): V2Callback {
  const ledger = options.ledger ?? confirmationLedger
  const textMode = options.textMode ?? 'json'
  const callback: V2Callback = async (rawArgs, extra) => {
    let args = rawArgs ?? {}
    const action = actionOf(args)
    const label = `${def.name}(${action})`
    const session = (ctx.sessionState ?? { activeProjectId: null }) as V2SessionState
    const lang = resolveLang({ explicit: args.lang, session, db: ctx.desktopDb, text: freeTextOf(args) })
    const t = translator(lang, session.computer?.())
    // An external session that never named a language gets the default (the app's). Say so once, in its first
    // reply: a model talking to the person in Spanish learns to pass lang there, not after the dialogs went out
    // in English (Haiku often skipped it, the instructions alone were not enough).
    const langHint = session.external === true && !session.lang && !session.langHinted ? t('core.lang_hint', { lang }) : null
    if (langHint) session.langHinted = true
    const rows = () => { try { return ctx.registry.listProjects?.() ?? [] } catch { return [] } }
    const known: Known = { t, mission: id => { try { return getAgentConversation(ctx.desktopDb, id)?.title ?? null } catch { return null } } }
    /** The same where nothing else says which project it is about: the person's own dialog in their client, or a mission of none. */
    const knownAnywhere: Known = { ...known, project: slug => rows().find(row => row.slug === slug)?.name ?? slug }
    const askThem = (extra: unknown, preview: Preview, forPerson?: string) => askPerson(extra, t, { effect: spoken(preview.effect, knownAnywhere) }, forPerson)
    const reply = (envelope: V2Envelope) => {
      if (langHint) (envelope as V2Envelope & { lang?: string; langHint?: string }).langHint = langHint
      // An external client's decision that waits on the person: the menu, ready to show (in-app agents answer through cards).
      if (envelope.ok && session.external === true) {
        const ask = askOf(t, envelope.state as Parameters<typeof askOf>[1])
        if (ask) (envelope as V2Envelope & { ask?: string }).ask = ask
      }
      if (envelope.menuOther === undefined) {
        // A yes/no confirmation and a held entity's offers are menus as well.
        const other = envelope.ok ? menuOtherOf(lang, t, envelope)
          : ['confirmation_required', 'stale'].includes(envelope.error.code) || envelope.error.state?.offers?.length ? menuOtherOf(lang, t, { state: { offers: [true] } }) : undefined
        if (other) envelope.menuOther = other
      }
      return toCallToolResult(session.companion === true ? spokenAnswer(envelope, known) : envelope, textMode)
    }
    const fail = (err: unknown) => reply(failure(err, label))

    if (extra?.signal?.aborted) return fail(new V2ToolError('provider_unavailable', 'MCP request was cancelled before execution.'))
    const suppliedCapability = extra?.requestInfo?.headers?.[AGENT_CAPABILITY_HEADER]
    const capability = verifyAgentCapability(suppliedCapability)
    if (suppliedCapability !== undefined && !capability) return fail(new V2ToolError('unauthorized', 'Agent capability expired or was revoked. Start a new mission turn to reconnect.'))
    const signal = agentCallSignal(suppliedCapability, extra?.signal)

    const spec = def.actions[action]
    if (!spec) return fail(new V2ToolError('invalid_input', t('core.error.unknown_action', { action, actions: Object.keys(def.actions).join(', ') })))
    args = normalizeArgs(def, args)

    const callCtx = {
      ...ctx,
      sessionState: session,
      ...(capability ? { requestProjectId: capability.projectId, originConversationId: capability.conversationId, firstPartyAgent: true, agentMode: capability.mode } : {}),
      signal,
    } as V2CallContext
    const scope = (a: Record<string, unknown>) => ({ project: a.project, pinnedProjectId: callCtx.requestProjectId ?? null, sessionProjectId: session.activeProjectId })
    const confirmAboveUsd = readConfirmThreshold(ctx.desktopDb)
    // Read once per tier per call: a list marks many offers.
    const tiers = new Map<McpTier, boolean>()
    const tierAllowed = (tier: McpTier): boolean => {
      if (!tiers.has(tier)) tiers.set(tier, toolTierAllowed(callCtx, tier))
      return tiers.get(tier)!
    }
    callCtx.v2 = {
      tool: def.name, action, lang, t, view: resolveView(args), confirmAboveUsd,
      projects: rows,
      project: (a) => requireProjectRow(rows(), scope(a), t),
      target: (a, defaultKind, kinds) => resolveTarget(rows(), { ...scope(a), ref: a.ref, defaultKind, kinds, label }, t),
      state: (input) => buildDecisionState(input, { translate: t, policyFor: options.catalog.policyFor, confirmAboveUsd, tierAllowed }),
      catalog: options.catalog,
      own: options.own ?? [],
      dispatch: async (call) => {
        if (!options.dispatch) throw new V2ToolError('internal', `${label}: no dispatcher registered for ${call.tool}.`)
        return envelopeOfResult(await options.dispatch(call, extra))
      },
      progress: (progress, total, message) => {
        const token = extra?._meta?.progressToken
        if (token === undefined || !extra?.sendNotification) return
        extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress, ...(total !== undefined ? { total } : {}), ...(message ? { message } : {}) } })
          .catch(() => { /* notifications never fail the tool */ })
      },
    }

    async function decide(point: ChoicePoint): Promise<CallToolResult> {
      const run = async (call: { tool: string; args: Record<string, unknown> }, chosen: string): Promise<CallToolResult> => {
        // The decision point's language and wait budget carry over to the chosen call (control fields only).
        const waitMs = (args.options as Record<string, unknown> | undefined)?.waitMs
        const callOptions = call.args.options && typeof call.args.options === 'object' ? call.args.options as Record<string, unknown> : {}
        const callArgs = {
          ...call.args,
          ...(args.lang !== undefined && call.args.lang === undefined ? { lang: args.lang } : {}),
          ...(waitMs !== undefined && callOptions.waitMs === undefined ? { options: { ...callOptions, waitMs } } : {}),
        }
        const raw = call.tool === def.name ? await callback(callArgs, extra) : options.dispatch ? await options.dispatch({ tool: call.tool, args: callArgs }, extra) : null
        if (!raw) return fail(new V2ToolError('internal', `${label}: no dispatcher registered for ${call.tool}.`))
        return reply({ ...envelopeOfResult(raw), chosen })
      }
      const inClient = callCtx.firstPartyAgent !== true && session.elicitation?.() === true && readChoicesInClient(ctx.desktopDb)
      const picked = inClient ? await askChoice(extra, t, point) : null
      if (picked && picked !== 'decline' && 'id' in picked) return run(point.choices.find((choice) => choice.id === picked.id)!.call, picked.id)
      if (picked && picked !== 'decline' && 'other' in picked) {
        if (point.other?.call && point.other.field) return run({ tool: point.other.call.tool, args: withField(point.other.call.args, point.other.field, picked.other) }, 'other')
        return reply({ ...success({ other: picked.other }, t('core.choose.wrote', { text: picked.other.slice(0, 200) })), untrusted: ['/data/other', '/summary'], chosen: 'other' })
      }
      // No form (or the person closed it): the agent presents the menu and resends the chosen call.
      const other = point.other?.call && point.other.field ? { other: { field: point.other.field, call: point.other.call } } : {}
      return reply({ ...success({ question: point.question, choices: compactChoices(point.choices, { calls: true }), ...other }, t(picked === 'decline' ? 'core.choose.declined' : 'core.choose.menu')), untrusted: ['/data/question', '/data/choices/*/label', '/data/choices/*/effect'] })
    }

    // A decision point called without the choice: the person picks (client form) or the agent gets the menu.
    // A ref given as a name (the spec title a delivery, run or spec carries) becomes the ref it names.
    try { args = await resolveNamedRef(callCtx, def.name, args) } catch (err) { return fail(err) }

    if (spec.choose && spec.handler) {
      const choice = spec.choose
      const otherMissing = (spec.required ?? []).filter((field) => !choice.fields.includes(field) && !present(fieldValue(args, field)))
      if (!otherMissing.length && choice.fields.every((field) => !present(fieldValue(args, field)))) {
        try {
          const point = await choice.point(callCtx, args)
          if (hasDecision(point)) return await decide(point)
        } catch (err) {
          return fail(err)
        }
      }
    }

    const tier = resolveTier(spec.tier, args)
    const excepted = (() => { try { return spec.tierException?.(callCtx, args) === true } catch { return false } })()
    if (!toolTierAllowed(callCtx, tier) && !excepted) {
      // Alone (a Spec built on a rail, without the person): no destructive action on Specrails.
      if (callCtx.firstPartyAgent && callCtx.agentMode === 'alone' && tier === 'destructive') return fail(new V2ToolError('unauthorized', ALONE_DESTRUCTIVE_REFUSAL))
      // An external client is told the exact setting, and the call that turns it on (the person confirms it in the client's dialog).
      const raise = !callCtx.firstPartyAgent && tier !== 'read' ? { next: [{ tool: 'specrails_settings', args: { action: 'set', section: 'mcp', values: { [TIER_VALUE_KEY[tier]]: true } }, why: 'Turn the tier on (the person confirms it in this client\'s dialog).' }] } : {}
      return fail(new V2ToolError('unauthorized', tierRefusalMessage(tier), raise))
    }
    const missing = (spec.required ?? []).filter((field) => !present(fieldValue(args, field)))
    const needsOne = spec.oneOf?.length && !spec.oneOf.some((field) => present(fieldValue(args, field)))
    if (missing.length || needsOne) {
      const what = [...(missing.length ? [t('core.error.missing_list', { fields: missing.map((f) => `"${f}"`).join(', ') })] : []), ...(needsOne ? [t('core.error.needs_one_of', { fields: spec.oneOf!.join(', ') })] : [])].join('; ')
      const takes = [...(spec.required ?? []), ...(spec.oneOf?.length ? [spec.oneOf.join('|')] : [])].join(', ')
      return fail(new V2ToolError('invalid_input', t('core.error.missing_fields', { label, missing: what, takes }), {
        next: [{ tool: 'specrails_system', args: { action: 'help', options: { describe: `${def.name}.${action}` } }, why: 'The arguments this action takes.' }],
      }))
    }

    const operation = async (): Promise<CallToolResult> => {
      try {
        const confirmClass = resolveConfirm(spec.confirm, args)
        // Live in-app turn, destructive, not admitted by the action's own exception: the person's yes is required,
        // bound to the conversation (the yes arrives in a later turn, on another MCP session).
        const personYes = !excepted && needsPersonYes(callCtx, tier)
        const conversationId = callCtx.originConversationId ?? ''
        const sessionKey = personYes ? conversationConfirmationKey(conversationId) : session.sessionKey ?? 'default'
        const binding = (version: string) => ({ session: sessionKey, tool: def.name, args, version })
        let forPerson: string | undefined, nothingToAsk = false
        const buildPreview = async (): Promise<Preview> => {
          const input: PreviewInput = spec.preview ? await spec.preview(callCtx, args) : { version: `a${shortHash(bindingArgs(args))}`, refs: typeof args.ref === 'string' ? [args.ref] : [] }
          forPerson = input.forPerson
          nothingToAsk = input.nothingToAsk === true
          const sentences = [input.effect ?? t('core.confirm.effect.default', { label })]
          if (confirmClass && !input.whole) sentences.push(t(`core.confirm.class.${confirmClass}`))
          if (input.cost) {
            sentences.push(input.cost.forecastUsd ? t(input.cost.basis === 'similar' ? 'core.confirm.cost_similar' : 'core.confirm.cost', { low: input.cost.forecastUsd[0].toFixed(2), high: input.cost.forecastUsd[1].toFixed(2) }) : t('core.confirm.cost_unknown'))
            if (input.cost.runs > 1) sentences.push(t('core.confirm.runs', { count: input.cost.runs }))
          }
          return {
            label, effect: sentences.join(' '), class: confirmClass ?? (personYes ? 'irreversible' : 'costly'), refs: input.refs ?? [],
            reversible: confirmClass ? confirmClass !== 'irreversible' : !personYes, external: confirmClass === 'external',
            ...(input.cost ? { cost: input.cost } : {}), version: input.version, ...(input.card && session.companion === true ? { card: input.card } : {}),
          }
        }
        const firstParty = callCtx.firstPartyAgent === true
        const own = confirmClass && !firstParty && session.companion !== true ? spec.ownYes?.(callCtx, args) ?? null : null
        const asks = session.elicitation?.() === true && (own !== null || readConfirmInClient(ctx.desktopDb))

        // The exact call that confirms: the same arguments (no dryRun) plus the token.
        // Never echoed when the arguments carry a write-only value (a secret stays out of the transcript).
        const resend = (confirmToken: string) => carriesSecret(args) ? undefined : { tool: def.name, args: { ...Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'dryRun' && key !== 'confirm')), confirm: confirmToken } }
        const outdated = (now: Preview): CallToolResult => {
          const fresh = ledger.issue(binding(now.version))
          return reply(failure(new V2ToolError('stale', t('core.confirm.stale'), { preview: now, confirmToken: fresh, resend: resend(fresh), reason: 'stale' }), label, `${label}: ${now.effect}`))
        }
        // Of what only the person's own dialog can confirm, a token is never given: the same call asks them again.
        const ownOutdated = (now: Preview): CallToolResult => reply(failure(new V2ToolError('stale', t('core.confirm.own_stale'), { preview: now, reason: 'stale' }), label, `${label}: ${now.effect}`))
        const required = (preview: Preview, confirmToken: string, declined = false): CallToolResult =>
          reply(failure(new V2ToolError('confirmation_required', t(declined ? 'core.confirm.declined' : 'core.confirm.required'), { preview, confirmToken, resend: resend(confirmToken), ...(declined ? { reason: 'declined' } : {}) }), label, `${label}: ${preview.effect}`))
        const costOf = (preview: Preview) => ({ highUsd: preview.cost ? preview.cost.forecastUsd?.[1] ?? null : undefined, runs: preview.cost?.runs })

        if (args.dryRun === true) {
          const preview = await buildPreview()
          const needed = personYes || (confirmClass !== null && !firstParty && !nothingToAsk && confirmNeeded(confirmClass, costOf(preview), confirmAboveUsd))
          const confirmToken = needed && own === null ? ledger.issue(binding(preview.version)) : null
          // A client that can ask in its own dialog needs no separate preview turn: say so (the yes then costs no model turn).
          const dialog = needed && asks
          const again = confirmToken ? resend(confirmToken) : undefined
          return reply(success({ preview, wouldExecute: false, ...(confirmToken ? { confirmToken, ...(again ? { resend: again } : {}) } : {}) },
            t('core.confirm.dry_run', { label, effect: preview.effect }), dialog ? [t('core.confirm.dry_run_dialog')] : own !== null ? [t('core.confirm.own_yes', { where: own })] : []))
        }

        if (personYes) {
          const preview = await buildPreview()
          const ask = (message: string, token: string, reason?: string) =>
            reply(failure(new V2ToolError('confirmation_required', message, { preview, confirmToken: token, resend: resend(token), ...(reason ? { reason } : {}) }), label, `${label}: ${preview.effect}`))
          if (args.confirm === undefined || args.confirm === null || args.confirm === '') return ask(PERSON_YES_REQUIRED, ledger.issue(binding(preview.version)))
          const verdict = ledger.verify(args.confirm, binding(preview.version))
          if (!verdict.ok) {
            const { code, key } = STALE_REASON[verdict.reason]
            if (verdict.reason === 'malformed') return reply(failure(new V2ToolError(code, PERSON_YES_MISCOPIED, { preview, reason: verdict.reason }), label, `${label}: ${preview.effect}`))
            const fresh = ledger.issue(binding(preview.version))
            return reply(failure(new V2ToolError(code, `${t(key)} ${PERSON_YES_REQUIRED}`, { preview, confirmToken: fresh, resend: resend(fresh), reason: verdict.reason }), label, `${label}: ${preview.effect}`))
          }
          const issuedAt = ledger.issuedAt(args.confirm)
          // The token stays valid (unconsumed): the same resend works once the person answered.
          const no = issuedAt === null || !conversationId ? { why: '', silent: true } : whyNotAskedFor(ctx.desktopDb, conversationId, 'do it', issuedAt)
          if (no) return reply(failure(new V2ToolError('confirmation_required', no.silent ? PERSON_YES_MISSING : no.why, { preview, reason: no.silent ? 'person_not_answered' : 'not_a_yes' }), label, `${label}: ${preview.effect}`))
          ledger.consume(args.confirm as string)
          callCtx.personConfirmed = true
        }

        // First-party turns: cards govern their other confirmable calls; destructive ones were handled above.
        let confirmedInClient = false
        if (confirmClass && !firstParty) {
          const preview = await buildPreview()
          const needed = !nothingToAsk && confirmNeeded(confirmClass, costOf(preview), confirmAboveUsd)
          if (needed && own !== null) {
            const asked = asks ? await askThem(extra, preview, forPerson) : null
            if (asked !== 'accept') return reply(failure(new V2ToolError('unauthorized', t('core.confirm.own_yes', { where: own }), { preview, reason: asked === 'decline' ? 'declined' : 'not_asked' }), label, `${label}: ${preview.effect}`))
            const now = await buildPreview()
            if (now.version !== preview.version) return ownOutdated(now)
            confirmedInClient = true
          } else if (needed) {
            const confirmToken = ledger.issue(binding(preview.version))
            if (args.confirm === undefined || args.confirm === null || args.confirm === '') {
              // A client that can ask the person inside this call (MCP elicitation) gets the yes without another model turn.
              const asked = asks ? await askThem(extra, preview, forPerson) : null
              if (asked === 'accept') {
                // The dialog may stay open for minutes: the yes holds only for the state the person saw.
                const now = await buildPreview()
                if (now.version !== preview.version) return outdated(now)
                confirmedInClient = true
              } else return required(preview, confirmToken, asked === 'decline')
            } else {
              const verdict = ledger.verify(args.confirm, binding(preview.version))
              if (!verdict.ok) {
                const { code, key } = STALE_REASON[verdict.reason]
                return reply(failure(new V2ToolError(code, t(key), { preview, confirmToken, resend: resend(confirmToken), reason: verdict.reason }), label, `${label}: ${preview.effect}`))
              }
              ledger.consume(args.confirm as string)
            }
          }
        }

        if (!spec.handler) return fail(new V2ToolError('not_implemented', t('core.error.not_implemented', { label })))
        if (capability) recordMissionMcpAction(callCtx, def.name, args)
        if (confirmedInClient) callCtx.v2.confirmedInClient = true
        // An external client's change lands in a mission Desktop shows (mission-journal.ts).
        const journaled = journals(callCtx, tier, Boolean(capability))
        let journal: JournalTarget | null = null
        let handle: JournalHandle | null = null
        let late: JournalPatch | null = null
        if (journaled) {
          try { journal = openJournalMission(callCtx, def.name, action, args) } catch (err) { console.warn('[mcp] mission journal unavailable:', err instanceof Error ? err.message : err) }
          if (journal) callCtx.originConversationId = journal.conversationId
          // Work that settles after the call answered (an AI result) amends the call's row.
          callCtx.v2.journalLater = (patch) => { if (handle) handle.amend(patch); else late = patch }
        }
        let value: unknown
        // A call that takes a while tells the client it is alive (MCP progress), so a CLI shows "Merging… 6 s"
        // instead of silence. specrails_wait reports its own progress.
        const stopBeat = def.name === 'specrails_wait' ? () => {} : heartbeat(callCtx, def.name, action, t, label)
        try {
          value = await spec.handler(callCtx, args)
        } catch (err) {
          stopBeat()
          if (journal) recordJournalAction(callCtx, journal, { tool: def.name, action, tier, args, error: { code: err instanceof V2ToolError ? err.code : 'internal', message: err instanceof Error ? err.message : String(err) } }, journal.projectId ? known : knownAnywhere)
          if (!(err instanceof PreviewOutdated)) throw err
          // Without a yes to void, because there was nothing to ask, it is asked for the first time.
          const now = await buildPreview()
          if (own !== null) return ownOutdated(now)
          return confirmedInClient || present(args.confirm) ? outdated(now) : required(now, ledger.issue(binding(now.version)))
        }
        stopBeat()
        if (journaled) {
          journal ??= journalCreated(callCtx, value)
          if (journal) handle = recordJournalAction(callCtx, journal, { tool: def.name, action, tier, args, value }, journal.projectId ? known : knownAnywhere)
          if (handle && late) handle.amend(late)
        }
        if (tier !== 'read') emitActivity(callCtx, def.name, action, tier, def.title)
        const envelope = success(value, t('core.summary.done', { label }))
        if (confirmedInClient) envelope.confirmed = 'in_client'
        const base = isV2Result(value) ? value.pageBase : undefined
        // A screen the handler bounded itself (the Companion's mission) is not measured again.
        if (isV2Result(value) && value.bounded === true) return reply(envelope)
        return reply(guardSize(envelope, { capTokens: callCtx.sessionState.responseCapTokens ?? (isV2Result(value) ? value.capTokens : undefined) ?? spec.maxTokens ?? viewCap(callCtx.v2.view), ...(base ? { baseOffset: base.offset, basePath: base.path, cursorKey: base.key } : {}) }))
      } catch (err) {
        return fail(await explainOwnership(callCtx, args, err))
      }
    }

    if (capability && typeof suppliedCapability === 'string') {
      callCtx.acknowledgeAgentUpdates = (revision) => acknowledgeAgentSteering(ctx.desktopDb, suppliedCapability, revision)
      callCtx.acknowledgeAgentInputsRead = (inputIds) => acknowledgeAgentInputsRead(ctx.desktopDb, suppliedCapability, inputIds)
      callCtx.onMissionInput = (listener) => onAgentSteering(ctx.desktopDb, suppliedCapability, listener)
      return runWithAgentSteering(ctx.desktopDb, suppliedCapability, signal, operation, { acknowledgement: false })
    }
    callCtx.acknowledgeAgentUpdates = undefined
    callCtx.acknowledgeAgentInputsRead = undefined
    callCtx.onMissionInput = undefined
    return operation()
  }
  return callback
}

/** Registers one tool and returns its callback (registerV2Surface dispatches through it). */
export function registerV2Tool(server: McpServer, ctx: McpToolContext, def: V2ToolDef, options: RegisterOptions): V2Callback {
  const callback = v2ToolCallback(ctx, def, options)
  server.registerTool(def.name, {
    title: def.title,
    description: def.description,
    inputSchema: wireInput(def),
    outputSchema: V2_OUTPUT_SCHEMA,
    annotations: annotationsFor(def),
    ...((options.alwaysLoad ?? def.alwaysLoad) ? { _meta: { [ALWAYS_LOAD_META_KEY]: true } } : {}),
  }, callback)
  return callback
}
