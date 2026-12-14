/**
 * Session agent roles: the settings shapes shared by the app, project and
 * mission layers (pure, dependency-free; parsed the same way everywhere).
 *
 * Resolution (see `server/modules/agent-roles`): mission override > project
 * setting > app routing. The mission picker keeps governing the main agent;
 * these settings only decide the helpers it delegates to.
 */

export const AGENT_ROLE_IDS = ['builder', 'verifier', 'runner', 'scribe'] as const
export type AgentRoleId = (typeof AGENT_ROLE_IDS)[number]
/** Roles that exist only when a setting turns them on (`enabled: true`); the others are on unless turned off. None today: the scribe is on from the start of every Intent. */
export const OPT_IN_AGENT_ROLE_IDS: readonly AgentRoleId[] = []

/**
 * App-wide default for the helpers: `inherit` = every role runs on the
 * mission's own provider, model and effort (today's behaviour, the default);
 * `tiered` = verifier and runner use cheaper tiers of the SAME provider.
 */
export type RoleRouting = 'inherit' | 'tiered'
export const ROLE_ROUTINGS: readonly RoleRouting[] = ['inherit', 'tiered']
export const DEFAULT_ROLE_ROUTING: RoleRouting = 'inherit'

/** A role's model choice: the mission's own model, a cheaper tier of its provider, or an explicit model id of that provider. */
export type RoleModelChoice = 'inherit' | 'balanced' | 'fast' | (string & {})
export const ROLE_MODEL_TIERS = ['inherit', 'balanced', 'fast'] as const

export interface AgentRoleSetting {
  /** false removes the role (the orchestrator falls back to a general sub-agent). Default true, except an opt-in role (`OPT_IN_AGENT_ROLE_IDS`), which needs true. */
  enabled?: boolean
  /** Default: the app routing's choice for the role. */
  model?: RoleModelChoice
  /** Reasoning effort; `inherit` = the mission's. Default: the tier's (or the mission's). */
  effort?: string
  /**
   * The scribe only: the pre-hand-off of an Intent ends with a review of the code and its tests. Off unless
   * true (measured: it makes the tests better and costs a review or two, without always sparing a round).
   */
  review?: boolean
}

export type AgentRolesSetting = Partial<Record<AgentRoleId, AgentRoleSetting>>

/** Per mission: the person's override, above the project setting. */
export interface MissionRoleRouting {
  /** "Use the mission model for everything": every role runs exactly as the mission (today's behaviour). */
  useMissionModel?: boolean
  roles?: AgentRolesSetting
}

export class RoleSettingsValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RoleSettingsValidationError'
  }
}

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,119}$/
const EFFORT_RE = /^[a-z][a-z-]{0,23}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isRoleRouting(value: unknown): value is RoleRouting {
  return value === 'inherit' || value === 'tiered'
}

/** Tolerant read of the stored app routing (anything else = the default). */
export function readRoleRouting(raw: unknown): RoleRouting {
  return isRoleRouting(raw) ? raw : DEFAULT_ROLE_ROUTING
}

function parseRole(id: string, value: unknown): AgentRoleSetting | null {
  if (value === null) return null
  if (!isRecord(value)) throw new RoleSettingsValidationError(`${id} must be an object or null`)
  const unknownKeys = Object.keys(value).filter((key) => !['enabled', 'model', 'effort', ...(id === 'scribe' ? ['review'] : [])].includes(key))
  if (unknownKeys.length) throw new RoleSettingsValidationError(`${id} has unknown fields: ${unknownKeys.join(', ')}`)
  const out: AgentRoleSetting = {}
  if (value.enabled !== undefined) {
    if (typeof value.enabled !== 'boolean') throw new RoleSettingsValidationError(`${id}.enabled must be true or false`)
    out.enabled = value.enabled
  }
  if (value.review !== undefined && value.review !== null) {
    if (typeof value.review !== 'boolean') throw new RoleSettingsValidationError(`${id}.review must be true or false`)
    // Only what differs from the default is stored.
    if (value.review) out.review = true
  }
  if (value.model !== undefined && value.model !== null) {
    if (typeof value.model !== 'string' || !MODEL_RE.test(value.model.trim())) throw new RoleSettingsValidationError(`${id}.model must be inherit, balanced, fast or a model id`)
    out.model = value.model.trim()
  }
  if (value.effort !== undefined && value.effort !== null) {
    if (typeof value.effort !== 'string' || !EFFORT_RE.test(value.effort.trim())) throw new RoleSettingsValidationError(`${id}.effort must be inherit or an effort level`)
    out.effort = value.effort.trim()
  }
  return Object.keys(out).length ? out : null
}

/** Strict parse of a roles object (`{ builder?, verifier?, runner?, scribe? }`); null clears it. */
export function parseAgentRolesSetting(value: unknown): AgentRolesSetting | null {
  if (value === null) return null
  if (!isRecord(value)) throw new RoleSettingsValidationError('agentRoles must be an object or null')
  const unknownRoles = Object.keys(value).filter((key) => !(AGENT_ROLE_IDS as readonly string[]).includes(key))
  if (unknownRoles.length) throw new RoleSettingsValidationError(`unknown roles: ${unknownRoles.join(', ')} (${AGENT_ROLE_IDS.join(', ')})`)
  const out: AgentRolesSetting = {}
  for (const id of AGENT_ROLE_IDS) {
    if (value[id] === undefined) continue
    const role = parseRole(id, value[id])
    if (role) out[id] = role
  }
  return Object.keys(out).length ? out : null
}

/** Strict parse of a mission override; null clears it. */
export function parseMissionRoleRouting(value: unknown): MissionRoleRouting | null {
  if (value === null) return null
  if (!isRecord(value)) throw new RoleSettingsValidationError('roleRouting must be an object or null')
  const unknownKeys = Object.keys(value).filter((key) => key !== 'useMissionModel' && key !== 'roles')
  if (unknownKeys.length) throw new RoleSettingsValidationError(`roleRouting has unknown fields: ${unknownKeys.join(', ')}`)
  const out: MissionRoleRouting = {}
  if (value.useMissionModel !== undefined) {
    if (typeof value.useMissionModel !== 'boolean') throw new RoleSettingsValidationError('useMissionModel must be true or false')
    if (value.useMissionModel) out.useMissionModel = true
  }
  if (value.roles !== undefined) {
    const roles = parseAgentRolesSetting(value.roles)
    if (roles) out.roles = roles
  }
  return Object.keys(out).length ? out : null
}

/** Tolerant read of stored JSON (junk = nothing stored). */
export function readStoredJson<T>(raw: string | null | undefined, parse: (value: unknown) => T | null): T | null {
  if (!raw) return null
  try { return parse(JSON.parse(raw)) } catch { return null }
}
