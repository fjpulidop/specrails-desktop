import type { McpTier } from '../../mcp-tiers'
import { shortHash } from './canonical'
import type { Params, Translate } from './lang'
import { appState, type AppRunState, type CanonicalStatus } from './status-map'

/**
 * Decision-ready state: every entity answers what it is, why it waits, what
 * it can do now and which option the server recommends. One shape for Specs,
 * chains, cards and missions.
 *
 * The server owns legality: offers come only from domain rules (see
 * decision-sources.ts); MCP adds no policy. `buildDecisionState` localizes the
 * labels, fills tier/confirmation facts from the catalog and computes the
 * `version` every confirmToken binds to.
 */

/**
 * Why an entity waits:
 * - `stopped`: a rule stopped a Spec (`code` is the rule), or its delivery was taken back;
 * - `amendment`: the agent asked to change a criterion and waits for the answer;
 * - `delivery`: everything passes and publishing waits for the person's word (`code: findings` when review findings are still open);
 * - `chain`: a chain was held (`code: person` or `specrails`) or one of its Specs stopped (`code: stopped`);
 * - `merge`: everything of a plan is built, and what it delivered is not merged yet;
 * - `limit`: a spend limit of the project or the app is reached;
 * - `quota` / `network` / `provider`: the provider's usage limit, its network, or its service is down; `capacity`: every place is taken;
 * - `signin`: an engine, or git, asks the person to sign in; `engine`: it does not start, or keeps failing;
 * - `question`: a mission asks the person (its reply chips or a card wait for an answer);
 * - `input`: what the person sent a mission waits behind the running turn (`code` says why);
 * - `elsewhere`: another of the person's computers has it (`code: chain` when it has the whole chain): here it can only be read.
 */
type HoldKind = 'schedule' | 'stopped' | 'amendment' | 'intent' | 'start' | 'delivery' | 'chain' | 'merge' | 'limit' | 'quota' | 'capacity' | 'network' | 'provider' | 'signin' | 'engine' | 'question' | 'input' | 'elsewhere'

/**
 * How a confirmable action is classified. Null: no confirmation.
 * - irreversible: always confirm; it cannot be undone.
 * - risky: always confirm; reversible, but it lowers a safeguard or touches a lot at once until undone.
 * - external: always confirm; it changes a system outside Specrails.
 * - costly: confirm above the spend threshold, for several runs, or when the forecast is unknown.
 */
export type ConfirmClass = 'irreversible' | 'risky' | 'external' | 'costly'

interface Hold {
  kind: HoldKind
  /** Finer machine reason (the rule that stopped a Spec, who held a chain). */
  code?: string
  /** Localized sentence. */
  reason: string
  since: string | null
  /** What a queued entity waits for (`capacity/domain.ts` WaitingFor values). */
  waitingFor?: string[]
  /** Provider limit reset (ISO), when known. */
  resumeAt?: string | null
}

export interface OfferCall {
  tool: string
  args: Record<string, unknown>
}

export interface Offer {
  /** Stable within the entity: `build.alone`, `amendment.accept`, `deliver`, `chain.launch`… */
  id: string
  /** Localized, at most five words: what the person picks. */
  label: string
  /** Localized, one line: what happens if the person picks it. */
  effect?: string
  /** The exact call that executes this offer (also runnable through `specrails_inbox(act, offerId)`). */
  call: OfferCall
  tier: McpTier
  /** Present (true) only when it cannot be undone; absent means false (lean menus). */
  irreversible?: boolean
  /** Present (true) only when it changes a system outside Specrails. */
  external?: boolean
  /** USD range when the domain can estimate it. */
  costHint?: [number, number]
  /** Present (true) when executing it returns `confirmation_required` first (external MCP clients). */
  needsConfirm?: boolean
  /** Present (true) when its permission tier is off for this caller (Settings ▸ MCP): running it answers `unauthorized`. */
  off?: boolean
  /** Arguments only the person can supply, to add to `call.args` (`options.value`). */
  needs?: string[]
  /** Localized; why the server recommends or offers it. */
  why?: string
}

export interface DecisionState {
  status: CanonicalStatus
  /** The app's word for the status (one of its nine run states) and its localized label. */
  appState: AppRunState
  label: string
  /** e.g. `implement · step 3/7 · verify`. */
  phase?: string
  hold?: Hold
  offers: Offer[]
  /** offerId the domain recommends; absent when it has no preference. */
  recommended?: string
  cost?: { spentUsd: number; estimated: boolean; forecastUsd?: [number, number] }
  /** Hash of the decision-relevant state; confirmTokens bind to it. */
  version: string
}

// ── Builder ─────────────────────────────────────────────────────────────────

export interface HoldDraft {
  kind: HoldKind
  code?: string
  /** Message key; default `core.hold.<kind>[.<code>]` (falls back to `core.hold.<kind>`). */
  reasonKey?: string
  params?: Params
  /** What was said, word for word, when that is the reason; wins over reasonKey. */
  reason?: string
  since: string | null
  waitingFor?: string[]
  resumeAt?: string | null
}

export interface OfferDraft {
  id: string
  /** Message key of the label (`core.offer.*` or `<area>.offer.*`). */
  labelKey: string
  labelParams?: Params
  /** Text already in the person's language (an AI analysis option); wins over labelKey. */
  label?: string
  /** Message key of the effect; default: the label key with `.offer.` → `.choice.`. */
  effectKey?: string
  /** Effect text already in the person's language; wins over effectKey. */
  effect?: string
  call: OfferCall
  costHint?: [number, number]
  needs?: string[]
  whyKey?: string
  why?: string
}

export interface DecisionStateInput {
  status: CanonicalStatus
  phase?: string
  hold?: HoldDraft | null
  offers: readonly OfferDraft[]
  recommended?: string | null
  cost?: DecisionState['cost']
  /** Extra decision-relevant facts (row `updated_at`, head SHA, decision row id…) that must invalidate confirmations. */
  versionFacts?: unknown
}

export interface ActionPolicy {
  tier: McpTier
  confirm: ConfirmClass | null
}

/** The catalog's tier and confirmation class of a call (registry.ts `policyFor`). Null: unknown tool/action. */
export type PolicyLookup = (tool: string, action: string, args: Record<string, unknown>) => ActionPolicy | null

export interface DecisionEnv {
  translate: Translate
  policyFor: PolicyLookup
  /** "Ask before spending" threshold (USD); costly offers above it need confirmation. */
  confirmAboveUsd: number
  /** Whether the caller may run a tier now; an offer whose tier it may not is marked `off`. Omitted: every tier. */
  tierAllowed?: (tier: McpTier) => boolean
}

/** Whether a call of this class needs a confirmToken, given what its cost forecast says. */
export function confirmNeeded(confirm: ConfirmClass | null, forecast: { highUsd?: number | null; runs?: number | null }, thresholdUsd: number): boolean {
  if (confirm === 'irreversible' || confirm === 'risky' || confirm === 'external') return true
  if (confirm !== 'costly') return false
  if ((forecast.runs ?? 1) > 1) return true
  // An unknown forecast is treated as above the threshold (conservative).
  return forecast.highUsd === undefined || forecast.highUsd === null || forecast.highUsd > thresholdUsd
}

/** The state version: stable across languages and costs, sensitive to everything that changes legality. */
export function stateVersion(input: Pick<DecisionStateInput, 'status' | 'phase' | 'hold' | 'offers' | 'recommended' | 'versionFacts'>): string {
  return shortHash({
    s: input.status,
    p: input.phase ?? null,
    h: input.hold ? { k: input.hold.kind, c: input.hold.code ?? null, s: input.hold.since, r: input.hold.resumeAt ?? null, w: input.hold.waitingFor ?? null } : null,
    o: input.offers.map((offer) => [offer.id, offer.call.tool, offer.call.args]),
    r: input.recommended ?? null,
    f: input.versionFacts ?? null,
  })
}

export function holdReason(hold: HoldDraft, translate: Translate): string {
  if (hold.reason) return hold.reason
  if (hold.reasonKey) return translate(hold.reasonKey, hold.params)
  if (hold.code) {
    const specific = `core.hold.${hold.kind}.${hold.code}`
    const text = translate(specific, hold.params)
    if (text !== specific) return text
  }
  return translate(`core.hold.${hold.kind}`, hold.params)
}

/** The effect key an offer's label key implies (`core.offer.run.resume` → `core.choice.run.resume`). */
function effectKeyOf(labelKey: string): string {
  return labelKey.replace('.offer.', '.choice.')
}

function offerEffect(draft: OfferDraft, translate: Translate): string | undefined {
  if (draft.effect) return draft.effect
  const key = draft.effectKey ?? effectKeyOf(draft.labelKey)
  const text = translate(key, draft.labelParams)
  return text && text !== key ? text : undefined
}

/**
 * Builds the state. Offers come back with the recommended one first (a menu reads top-down); the
 * version hashes them in the domain's own order. Throws (a programming error, caught by tests) when an
 * offer targets a call the catalog does not have, or when two offers share
 * an id. A `recommended` id that is not an offer is dropped.
 */
export function buildDecisionState(input: DecisionStateInput, env: DecisionEnv): DecisionState {
  const seen = new Set<string>()
  const offers: Offer[] = input.offers.map((draft) => {
    if (seen.has(draft.id)) throw new Error(`Duplicate offer id "${draft.id}".`)
    seen.add(draft.id)
    const action = typeof draft.call.args.action === 'string' ? draft.call.args.action : ''
    const policy = env.policyFor(draft.call.tool, action, draft.call.args)
    if (!policy) throw new Error(`Offer "${draft.id}" targets unknown call ${draft.call.tool}(${action}).`)
    const offer: Offer = {
      id: draft.id,
      label: draft.label ?? env.translate(draft.labelKey, draft.labelParams),
      call: draft.call,
      tier: policy.tier,
    }
    if (policy.confirm === 'irreversible') offer.irreversible = true
    if (policy.confirm === 'external') offer.external = true
    if (confirmNeeded(policy.confirm, { highUsd: draft.costHint?.[1] }, env.confirmAboveUsd)) offer.needsConfirm = true
    if (env.tierAllowed && !env.tierAllowed(policy.tier)) offer.off = true
    const effect = offerEffect(draft, env.translate)
    if (effect) offer.effect = effect
    if (draft.costHint) offer.costHint = draft.costHint
    if (draft.needs?.length) offer.needs = draft.needs
    const why = draft.why ?? (draft.whyKey ? env.translate(draft.whyKey) : undefined)
    if (why) offer.why = why
    return offer
  })
  const recommended = input.recommended && seen.has(input.recommended) ? input.recommended : undefined
  const ordered = recommended ? [...offers.filter((offer) => offer.id === recommended), ...offers.filter((offer) => offer.id !== recommended)] : offers
  const state: DecisionState = {
    status: input.status,
    appState: appState(input.status),
    label: env.translate(`core.status.${input.status}`),
    offers: ordered,
    version: stateVersion(input),
  }
  if (input.phase) state.phase = input.phase
  if (input.hold) {
    const hold: Hold = { kind: input.hold.kind, reason: holdReason(input.hold, env.translate), since: input.hold.since }
    if (input.hold.code) hold.code = input.hold.code
    if (input.hold.waitingFor?.length) hold.waitingFor = input.hold.waitingFor
    if (input.hold.resumeAt) hold.resumeAt = input.hold.resumeAt
    state.hold = hold
  }
  if (recommended) state.recommended = recommended
  if (input.cost) state.cost = input.cost
  return state
}

