// Reasoning effort of a loop launch: where the requested level came from, and
// what Core's roles are really asked to run at.
//
// Precedence, most specific first:
//   explicit launch choice  >  project / loop role setting  >  global Settings
//   default (Specrails Agents)  >  none (the provider CLI's own default).
//
// An explicit choice is a contract (`required`): Core must confirm it or the run
// is refused at launch, before anything is spent (unchanged).
//
// The global default is a preference. It travels to Core marked as one
// (`effortMode: "preference"`, Core capability `effortPreference`): Core asks the
// installed provider once per role invocation and either sends the level or runs
// that role at the provider default, and records which. Nothing about a default
// can fail a run, at launch or later. Desktop does not probe the provider itself:
// the decision has one owner, the process that makes the call.
//
// A Core without the capability would refuse an unconfirmed level (and could do
// so after the run had spent), so it is not sent the default at all: the roles
// keep their own effort or the provider default, as before defaults reached Core,
// and the run records that the default was not applied.

import { isLocalAdapterId } from '../../../providers/registry'
import type { RuntimeConfig, RuntimeEffortMode, RuntimeProvider, RuntimeProviderOverride } from '../../agent-runtime/runtime/agent-runtime-settings'

/** Who chose the launch's effort. Only `settings-default` is a preference. */
export type LaunchEffortSource = 'launch' | 'loop' | 'role-engine' | 'settings-default'

/** Frozen on the run's launch configuration (`launch_config_json.effortResolution`). */
export interface LaunchEffortResolution {
  requested: string
  source: LaunchEffortSource
  /** What happens when the provider cannot confirm the level. */
  onUnconfirmed: 'refuse' | 'provider-default'
}

export const LAUNCH_EFFORT_RESOLUTION_KEY = 'effortResolution'

export function launchEffortResolution(requested: string | undefined, source: LaunchEffortSource | undefined): LaunchEffortResolution | undefined {
  if (!requested || !source) return undefined
  return { requested, source, onUnconfirmed: source === 'settings-default' ? 'provider-default' : 'refuse' }
}

const SOURCES: readonly LaunchEffortSource[] = ['launch', 'loop', 'role-engine', 'settings-default']

/** Reads the frozen record back; anything malformed is "no record" (runs launched before it existed). */
export function readLaunchEffortResolution(launchConfig: Record<string, unknown> | undefined): LaunchEffortResolution | null {
  const raw = launchConfig?.[LAUNCH_EFFORT_RESOLUTION_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { requested, source } = raw as Record<string, unknown>
  if (typeof requested !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(requested) || !SOURCES.includes(source as LaunchEffortSource)) return null
  return launchEffortResolution(requested, source as LaunchEffortSource) ?? null
}

/**
 * What Core is asked for, and why. `applied` is what is known at launch: the level for an
 * explicit choice, null when the provider default runs, and null for `default-preferred`,
 * where Core decides per role invocation (the run's efficiency events say what each role got).
 */
export type CoreEffortOutcome =
  | { kind: 'none'; requested: null; applied: null }
  | { kind: 'explicit'; requested: string; applied: string }
  | { kind: 'default-preferred'; requested: string; applied: null }
  | { kind: 'default-not-forwarded'; requested: string; applied: null; reason: 'role-settings' | 'mixed-providers' | 'local-engine' | 'config-unavailable' | 'core-unsupported' }

export interface CoreEffortDecision {
  /** The override to hand to Core's bridge for this run. */
  providerOverride: RuntimeProviderOverride | undefined
  outcome: CoreEffortOutcome
  /** Run-log line for the person; null when there is nothing to say (no effort, or an explicit choice). */
  line: string | null
  /**
   * What the compiled prompt steps and the legacy Decider carry: the explicit level, or the
   * default together with its `preference` mark; nothing when the default is not forwarded.
   */
  stepEffort: { effort?: string; effortMode?: RuntimeEffortMode }
}

/**
 * What a run records about its effort (`loop_runs.runtime_metadata_json.launchEffort`): the
 * level asked for, what the launch handed to Core and why. `applied` is the level for an explicit
 * choice and null when the default was not forwarded (the provider default runs). For
 * `default-preferred` it is null because the launch does not know: Core applies the level per
 * role invocation and each invocation's efficiency event records requested vs applied.
 * `loop_runs.reasoning_effort` keeps the requested level.
 */
export interface LaunchEffortFacts {
  requested: string | null
  applied: string | null
  /** The two `Legacy` kinds were written while Desktop still probed the provider itself; they are read, never written. */
  outcome: CoreEffortOutcome['kind'] | LegacyEffortOutcome
  source?: LaunchEffortSource
  /** Why a default was not forwarded (`default-not-forwarded`: the rule). */
  reason?: string
}

export function launchEffortFacts(outcome: CoreEffortOutcome, resolution: LaunchEffortResolution | null): LaunchEffortFacts {
  const reason = outcome.kind === 'default-not-forwarded' ? outcome.reason : undefined
  return { requested: outcome.requested, applied: outcome.applied, outcome: outcome.kind, ...(resolution ? { source: resolution.source } : {}), ...(reason ? { reason } : {}) }
}

/** `default-applied`: Desktop's own probe confirmed the default and sent it as a plain effort; `default-unconfirmed`: it did not, and the provider default ran. */
export type LegacyEffortOutcome = 'default-applied' | 'default-unconfirmed'
const EFFORT_OUTCOMES: readonly LaunchEffortFacts['outcome'][] = ['none', 'explicit', 'default-preferred', 'default-not-forwarded', 'default-applied', 'default-unconfirmed']
const EFFORT_LEVEL = /^[a-z][a-z0-9_-]{0,31}$/

/** Tolerant reader for stored facts; null for a run launched before they were recorded. */
export function readLaunchEffortFacts(value: unknown): LaunchEffortFacts | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const level = (item: unknown): string | null => typeof item === 'string' && EFFORT_LEVEL.test(item) ? item : null
  if (!EFFORT_OUTCOMES.includes(raw.outcome as LaunchEffortFacts['outcome'])) return null
  return {
    requested: level(raw.requested), applied: level(raw.applied), outcome: raw.outcome as LaunchEffortFacts['outcome'],
    ...(SOURCES.includes(raw.source as LaunchEffortSource) ? { source: raw.source as LaunchEffortSource } : {}),
    ...(typeof raw.reason === 'string' && raw.reason ? { reason: raw.reason.slice(0, 200) } : {}),
  }
}

/** The role assignments of a loop recipe that defines its own agents (structural view). */
export interface LoopRoleSettings { agents: Record<string, RoleChoice>; fixer?: RoleChoice; roles?: Record<string, RoleChoice> }
type RoleChoice = { provider: string; model?: string; effort?: string; escalation?: { model: string; effort?: string } }
const ownsEffort = (role: RoleChoice): boolean => role.effort !== undefined || role.escalation?.effort !== undefined

/**
 * Completes the provider override Core receives with the launch's default effort.
 *
 * `resolution` says who chose `effort`: the record a rail launch froze, or the one the
 * launch door declared on its request (`LoopRunRequest.effortSource`). Null with an
 * `effort` is an explicit level. Every door that fills the effort from the Settings
 * default must say so, or the default would travel as a must-confirm level.
 *
 * `providerOverride` is the override as the launch admitted it (explicit choices
 * only). A loop that defines its own roles has no project roles to override: its
 * `inherit` roles take the launch engine, so without an admitted override the
 * launch engine itself is handed over. A default is forwarded only where no
 * closer setting owns the effort, only as a preference, and only to a Core that
 * knows what a preference is. No provider is probed here.
 */
export function resolveCoreLaunchEffort(input: {
  providerOverride: RuntimeProviderOverride | undefined
  resolution: LaunchEffortResolution | null
  /** The launch engine (`loop_runs.provider` / `model` / `reasoning_effort`). */
  provider: string
  model: string
  effort: string | undefined
  /** The loop's own role settings (`graph.config.agents`), when it defines them: its `inherit`
   *  roles take the override, and a role's own effort already wins there. */
  loopAgents: LoopRoleSettings | undefined
  /** The project's role settings; read only when the loop does not define its own roles. */
  loadProjectConfig: () => RuntimeConfig
  /** The app's configured connections; read only for a loop that defines its own roles. */
  loadProviders: () => RuntimeProvider[]
  /** The running Core advertises `effortPreference`: it treats `effortMode: "preference"` as one. */
  corePreference: boolean
}): CoreEffortDecision {
  const admitted = input.providerOverride
  const resolution = input.resolution
  const loopEngine = input.loopAgents ? { provider: input.provider, model: input.model } : undefined
  if (!resolution || resolution.source !== 'settings-default' || admitted?.effort !== undefined) {
    // Explicit choices stay exactly as admitted: Core refuses an unconfirmed level at launch.
    const providerOverride = admitted ?? (loopEngine ? { ...loopEngine, ...(input.effort ? { effort: input.effort } : {}) } : undefined)
    const effort = providerOverride?.effort
    // `input.effort` of a Settings default is only the level asked for: steps never carry it unmarked.
    // Without a record the caller declared no source, which is an explicit level (`LoopRunRequest.effortSource`).
    const stepEffort = resolution?.source === 'settings-default' ? effort : input.effort
    // What Core is handed as a must-confirm level: on the override, or only on the compiled steps and the
    // Decider when the launch has no override. Either way the run asked for it, and records that.
    const carried = effort ?? stepEffort
    return { providerOverride, outcome: carried ? { kind: 'explicit', requested: carried, applied: carried } : { kind: 'none', requested: null, applied: null }, line: null,
      stepEffort: stepEffort ? { effort: stepEffort } : {} }
  }
  const requested = resolution.requested
  const provider = admitted?.provider ?? input.provider
  // The override as it runs when the default is not forwarded: never the default's level.
  const fallback = admitted ?? loopEngine
  const notForwarded = (reason: Extract<CoreEffortOutcome, { kind: 'default-not-forwarded' }>['reason']): CoreEffortDecision => ({
    providerOverride: fallback, outcome: { kind: 'default-not-forwarded', requested, applied: null, reason }, stepEffort: {},
    line: `[runtime] Reasoning effort: the Settings default '${requested}' for ${provider} is not applied to this run (${NOT_FORWARDED_REASON[reason]}); those roles keep their own effort or the provider default.\n`,
  })
  // A Core that cannot treat the level as a preference would refuse it when unconfirmed, possibly
  // after the run had spent: it is not sent a default at all.
  if (!input.corePreference) return notForwarded('core-unsupported')
  // A local engine chosen at launch carries no effort (admission drops even an explicit one); a
  // default follows the same rule. A loop's own `inherit` roles do carry the launch effort on a
  // local connection, when that connection declares the knob (checked below, once it is loaded).
  const localEngine = isLocalAdapterId(provider)
  if (localEngine && !input.loopAgents) return notForwarded('local-engine')

  let candidate: RuntimeProviderOverride
  try {
    if (input.loopAgents) {
      const connection = input.loadProviders().find(entry => entry.id === provider)
      if (localEngine && !(connection?.kind === 'openai-compatible' && connection.supportsReasoningEffort === true)) return notForwarded('local-engine')
      const loopRoles: RoleChoice[] = [...Object.values(input.loopAgents.agents), ...(input.loopAgents.fixer ? [input.loopAgents.fixer] : []), ...Object.values(input.loopAgents.roles ?? {})]
      // Only `inherit` roles without their own effort (base or escalation) take the launch engine's.
      if (!loopRoles.some(role => role.provider === 'inherit' && !ownsEffort(role))) return notForwarded('role-settings')
      candidate = { ...(admitted ?? loopEngine!), effort: requested, effortMode: 'preference' }
    } else {
      const project = input.loadProjectConfig()
      const roles: RoleChoice[] = [...Object.values(project.agents), ...(project.fixer ? [project.fixer] : []), ...Object.values(project.roles ?? {})]
      if (admitted) {
        // A role whose provider and model the override leaves alone keeps its own effort: that setting is closer than the default.
        if (roles.some(role => role.provider === admitted.provider && (admitted.model === undefined || admitted.model === role.model) && ownsEffort(role))) return notForwarded('role-settings')
      } else {
        if (roles.some(ownsEffort)) return notForwarded('role-settings')
        // No engine was chosen: an override would move every role to one provider. Per-role providers keep their own settings.
        if (roles.some(role => role.provider !== provider)) return notForwarded('mixed-providers')
      }
      candidate = { ...(admitted ?? { provider }), effort: requested, effortMode: 'preference' }
    }
  } catch {
    // Unreadable or inconsistent settings are reported by the launch itself; the default just stays out of it.
    return notForwarded('config-unavailable')
  }
  return {
    providerOverride: candidate, outcome: { kind: 'default-preferred', requested, applied: null }, stepEffort: { effort: requested, effortMode: 'preference' },
    line: `[runtime] Reasoning effort: '${requested}' (Settings default for ${provider}) is requested as a preference; each role applies it when its provider confirms the level and otherwise runs at the provider default, and says so.\n`,
  }
}

const NOT_FORWARDED_REASON: Record<Extract<CoreEffortOutcome, { kind: 'default-not-forwarded' }>['reason'], string> = {
  'role-settings': 'the role settings choose their own effort',
  'mixed-providers': "the project's roles run on different providers; set the effort per role",
  'local-engine': 'local engines take no launch effort',
  'config-unavailable': 'the role settings could not be read',
  'core-unsupported': 'the installed Core cannot treat an effort as a preference; update Core to apply Settings defaults',
}
