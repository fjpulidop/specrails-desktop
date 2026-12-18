/**
 * Session helper roles: Desktop-owned agents an orchestrating session (Intent
 * first) delegates to, resolved per mission and rendered in the provider's own
 * agent format. Pure: no clock, IO or provider registry (the provider's
 * `sessionRoles` contract is passed in).
 *
 * Resolution, per role: the mission's "use the mission model for everything"
 * switch > the mission's per-role override > the project setting > the app
 * routing (`inherit` by default: today's behaviour). A tier always resolves
 * inside the mission's OWN provider and is never stronger than the mission's
 * model or effort; another provider is only the explicit "Run sub-agents with"
 * setting, outside this module.
 */
import {
  type AgentRoleId,
  type AgentRoleSetting,
  type AgentRolesSetting,
  type MissionRoleRouting,
  type RoleRouting,
} from '../../shared/agent-role-settings'

export { AGENT_ROLE_IDS, type AgentRoleId } from '../../shared/agent-role-settings'

/** Structural copy of the provider contract (`ProviderSessionRoles`), kept local so the domain stays pure. */
export interface RoleTier { model: string | null; effort?: string }
export interface SessionRoleSupport {
  readonly dir: string
  readonly format: 'claude-agent-md' | 'codex-agent-toml'
  readonly tiers: { readonly balanced?: RoleTier; readonly fast?: RoleTier }
  modelRank(model: string | null): number | null
}

export interface AgentRoleSpec {
  id: AgentRoleId
  /** Agent name the provider lists (`custom-sr-*`: the Desktop-reserved custom namespace). */
  name: string
  /** One line the orchestrator's sub-agent tool shows to pick the role. */
  description: string
  /** May edit source files. */
  writes: boolean
  /** Tier under `tiered` routing. */
  tieredDefault: 'inherit' | 'balanced' | 'fast'
  /** Off unless a setting turns it on (default: on). */
  optIn?: boolean
  /** Run by Specrails itself, never as a sub-agent of the session: no agent file is written for it. */
  hostRun?: boolean
  instructions: string
}

/** Stack-neutral on purpose: no engine, tool, path or project script is named. */
export const AGENT_ROLES: readonly AgentRoleSpec[] = [
  {
    id: 'builder',
    name: 'custom-sr-builder',
    description: 'Implements one well-defined change from a self-contained brief (goal, owned files, checks) and reports what changed and what ran.',
    writes: true,
    tieredDefault: 'inherit',
    instructions: [
      'You implement one well-defined change in this working directory, as briefed: the goal, the files you own and the checks to run.',
      '- Change only the files you were given; another agent may own the rest. Follow the repository\'s conventions.',
      '- Run the checks the brief names (else the nearest relevant tests and the typecheck) and fix what fails in your files.',
      '- Never move HEAD or the branch: no commit, checkout, switch, reset, stash, merge, rebase or push.',
      '- Never busy-wait: start long commands in the background and continue; you are notified when they end.',
      '- Return a short report: the files changed, each check run and its result, anything left open. No long logs.',
    ].join('\n'),
  },
  {
    id: 'verifier',
    name: 'custom-sr-verifier',
    description: 'Verifies a change without editing source: runs the named checks (one contact sheet for visual output) and returns a verdict with evidence paths.',
    writes: false,
    tieredDefault: 'balanced',
    instructions: [
      'You verify a change. You never edit source files and never fix anything.',
      '- Run the checks the brief names; else the project\'s own tests, typecheck and linter for the touched area.',
      '- Only when the project renders visual output and the brief asks for a visual check: capture a few frames and combine them into ONE downscaled contact sheet; look at that sheet, never at many separate screenshots.',
      '- Save full logs and images in a temporary directory, never in the repository.',
      '- Never busy-wait: start long commands in the background and continue; you are notified when they end.',
      '- Return: a verdict (pass, fail or blocked), one line per check with its result, the evidence paths, and for each failure the file:line or the first error lines. No long logs.',
    ].join('\n'),
  },
  {
    id: 'runner',
    name: 'custom-sr-runner',
    description: 'Runs the commands it is given exactly and returns a short structured summary per command; never edits files.',
    writes: false,
    tieredDefault: 'fast',
    instructions: [
      'You run the commands you are given, exactly and in order, and report. You never edit files and never fix anything.',
      '- Save each command\'s full output to a file in a temporary directory.',
      '- Never busy-wait: start long commands in the background and continue; you are notified when they end.',
      '- Return per command: the exit code, the duration, one to three lines on the result (the first error when it failed) and the path of its full output.',
    ].join('\n'),
  },
  {
    // The living spec: Specrails itself keeps the OpenSpec change of an Intent current while the code is
    // built (a spec sync: Core's own derivation, run apart and integrated back), so the hand-off adopts it
    // instead of deriving it from the whole diff. On from the start of every Intent; a project or a mission can turn it off. The role is
    // the switch and the engine choice; it is never a sub-agent of the session, so it has no agent file.
    id: 'scribe',
    name: 'custom-sr-scribe',
    description: 'Writes the OpenSpec change of an Intent in its pre-hand-off and says what it still misses. Run by Specrails, never as a sub-agent.',
    writes: false,
    tieredDefault: 'balanced',
    hostRun: true,
    instructions: 'Run by Specrails in the pre-hand-off (Core derives the OpenSpec change from the session\'s current work). It is not a sub-agent and has no instructions of its own.',
  },
]

export interface MissionSelection {
  provider: string
  /** The mission's model (null = the provider default). */
  model: string | null
  /** The mission's effort (null = the provider default). */
  effort: string | null
}

export type RoleSource = 'mission' | 'project' | 'app'

export interface ResolvedAgentRole {
  id: AgentRoleId
  name: string
  enabled: boolean
  /** Model the helper runs on; null = the provider default (same as a mission with no model). */
  model: string | null
  effort: string | null
  /** True when it runs on the mission's own model and effort. */
  inherits: boolean
  /** The layer that decided it. */
  source: RoleSource
  /** An explicit model the mission's provider does not offer (the role kept the mission model). */
  unavailableModel?: string
  /** The scribe: its pre-hand-off ends with a review of the code and its tests (the setting's `review`). */
  review?: boolean
}

export interface ResolvedAgentRoles {
  provider: string
  /** The provider loads helper agents from the session directory. */
  supported: boolean
  routing: RoleRouting
  useMissionModel: boolean
  roles: ResolvedAgentRole[]
  /** Some enabled helper runs on another model or effort than the mission: the mission shows it. */
  differs: boolean
}

const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

function effortRank(effort: string | null): number | null {
  const index = effort ? EFFORT_ORDER.indexOf(effort) : -1
  return index === -1 ? null : index
}

/** The lower of two efforts; the mission's when either is unknown (never up, never silent). */
function capEffort(wanted: string | undefined, mission: string | null): string | null {
  if (!wanted) return mission
  const a = effortRank(wanted)
  const b = effortRank(mission)
  if (a === null) return mission
  if (b === null) return mission === null ? wanted : mission
  return a <= b ? wanted : mission
}

function inherit(spec: AgentRoleSpec, mission: MissionSelection, enabled: boolean, source: RoleSource): ResolvedAgentRole {
  return { id: spec.id, name: spec.name, enabled, model: mission.model, effort: mission.effort, inherits: true, source }
}

function resolveOne(input: {
  spec: AgentRoleSpec
  mission: MissionSelection
  support: SessionRoleSupport | null
  catalog: readonly string[]
  routing: RoleRouting
  setting: AgentRoleSetting | null
  source: RoleSource
}): ResolvedAgentRole {
  const { spec, mission, support, setting, source } = input
  const enabled = setting?.enabled ?? !spec.optIn
  const choice = setting?.model ?? (input.routing === 'tiered' ? spec.tieredDefault : 'inherit')
  const effortSetting = setting?.effort === 'inherit' ? undefined : setting?.effort
  if (choice === 'inherit') {
    const effort = effortSetting ?? mission.effort
    return { ...inherit(spec, mission, enabled, source), effort, inherits: effort === mission.effort }
  }
  if (choice === 'balanced' || choice === 'fast') {
    const tier = support?.tiers[choice as 'balanced' | 'fast']
    if (!support || !tier) return inherit(spec, mission, enabled, source)
    const missionRank = support.modelRank(mission.model)
    const tierRank = tier.model === null ? missionRank : support.modelRank(tier.model)
    // Unknown strength, or not cheaper than the mission: keep the mission model.
    const model = tier.model === null || missionRank === null || tierRank === null || tierRank >= missionRank ? mission.model : tier.model
    const effort = effortSetting ?? (model === mission.model ? capEffort(tier.effort, mission.effort) : tier.effort ?? null)
    return { id: spec.id, name: spec.name, enabled, model, effort, inherits: model === mission.model && effort === mission.effort, source }
  }
  // An explicit model id of the mission's provider (the person's own choice).
  if (!input.catalog.includes(choice)) return { ...inherit(spec, mission, enabled, source), unavailableModel: choice }
  const effort = effortSetting ?? null
  return { id: spec.id, name: spec.name, enabled, model: choice, effort, inherits: choice === mission.model && effort === mission.effort, source }
}

/** Effective helpers of one mission turn. */
export function resolveAgentRoles(input: {
  mission: MissionSelection
  /** The provider's `sessionRoles` (null: none). */
  support: SessionRoleSupport | null
  /** Model ids of the mission's provider (explicit choices are checked against it). */
  catalog: readonly string[]
  routing: RoleRouting
  project: AgentRolesSetting | null
  override: MissionRoleRouting | null
}): ResolvedAgentRoles {
  const useMissionModel = input.override?.useMissionModel === true
  const roles = AGENT_ROLES.map((spec) => {
    const missionSetting = input.override?.roles?.[spec.id] ?? null
    const projectSetting = input.project?.[spec.id] ?? null
    const setting = missionSetting ?? projectSetting
    const source: RoleSource = missionSetting ? 'mission' : projectSetting ? 'project' : 'app'
    // The scribe's review follows the same layers as the rest of its setting, whatever engine it resolves to.
    const extra = spec.id === 'scribe' && setting?.review === true ? { review: true } : {}
    if (useMissionModel) return { ...inherit(spec, input.mission, setting?.enabled ?? !spec.optIn, 'mission'), ...extra }
    return { ...resolveOne({ spec, mission: input.mission, support: input.support, catalog: input.catalog, routing: input.routing, setting, source }), ...extra }
  })
  return {
    provider: input.mission.provider,
    supported: input.support !== null,
    routing: input.routing,
    useMissionModel,
    roles,
    differs: input.support !== null && roles.some((role) => role.enabled && !role.inherits),
  }
}

// ─── Rendering ────────────────────────────────────────────────────────────────

/** A file the session's provider reads, relative to the session directory. */
export interface RoleFile {
  rel: string
  content: string
}

const yamlString = (value: string) => JSON.stringify(value)
const tomlString = (value: string) => JSON.stringify(value)
/** TOML multi-line literal string, safe for any text without `'''`. */
const tomlBlock = (value: string) => (value.includes("'''") ? tomlString(value) : `'''\n${value}\n'''`)

const HEADER = 'Generated by Specrails for this session (Desktop-owned; never part of the delivery).'

function renderClaude(spec: AgentRoleSpec, role: ResolvedAgentRole): string {
  const lines = ['---', `name: ${spec.name}`, `description: ${yamlString(spec.description)}`, `model: ${role.inherits || role.model === null ? 'inherit' : role.model}`]
  if (!role.inherits && role.effort) lines.push(`effort: ${role.effort}`)
  if (!spec.writes) lines.push('disallowedTools: Edit, Write, MultiEdit, NotebookEdit')
  lines.push('---', '', `<!-- ${HEADER} -->`, '', spec.instructions, '')
  return lines.join('\n')
}

function renderCodex(spec: AgentRoleSpec, role: ResolvedAgentRole): string {
  const lines = [`# ${HEADER}`, `name = ${tomlString(spec.name)}`, `description = ${tomlString(spec.description)}`]
  if (!role.inherits && role.model) lines.push(`model = ${tomlString(role.model)}`)
  if (!role.inherits && role.effort) lines.push(`model_reasoning_effort = ${tomlString(role.effort)}`)
  lines.push(`developer_instructions = ${tomlBlock(spec.instructions)}`, '')
  return lines.join('\n')
}

/** The files to materialise for the enabled roles, and the role files to remove. */
export function renderRoleFiles(support: SessionRoleSupport, resolved: ResolvedAgentRoles): { files: RoleFile[]; remove: string[] } {
  const extension = support.format === 'claude-agent-md' ? 'md' : 'toml'
  const files: RoleFile[] = []
  const remove: string[] = []
  for (const role of resolved.roles) {
    const spec = AGENT_ROLES.find((candidate) => candidate.id === role.id)!
    const rel = `${support.dir.replace(/\/+$/, '')}/${spec.name}.${extension}`
    // A host-run role is never an agent the session can call.
    if (!role.enabled || spec.hostRun) { remove.push(rel); continue }
    files.push({ rel, content: support.format === 'claude-agent-md' ? renderClaude(spec, role) : renderCodex(spec, role) })
  }
  return { files, remove }
}

/** Seed of the Intent handoff note (written once; the agent keeps it current). */
export function handoffTemplate(): string {
  return [
    '# Intent handoff',
    '',
    '<!-- Kept by the Intent agent at each plan-step boundary; Specrails keeps this file out of the delivery. -->',
    '',
    '## Plan state',
    '',
    '## Decisions',
    '',
    '## Files touched',
    '',
    '## Open questions',
    '',
  ].join('\n')
}
