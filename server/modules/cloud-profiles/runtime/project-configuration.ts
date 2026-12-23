/**
 * How a project is configured, as documents: its settings with its limits, its checks and what each repository says
 * (`settings`), the rules of its Specs (`rules`) and what its agents are told (`instructions`). Absent means as Specrails
 * comes, so two computers where nobody configured anything agree. Everything enters through the service that validates it
 * for the screens; what this computer cannot accept is kept beside and goes on being said (`kept-values.ts`).
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { DbInstance } from '../../../db'
import type { ProjectRepository, ProjectRepositoryInput } from '../../../project-repositories'
import { hasAdapter } from '../../../providers/registry'
import { normalizeAgentInstructions } from '../../agent-instructions'
import { createFileAgentInstructionsStore } from '../../agent-instructions/adapters/file-store'
import { commandHash, type RunnableCommand } from '../../accepted-commands/domain/command-hash'
import { CHECK_LISTS, WAITING_CHECKS_KEY, type CheckList, type ProjectCommands } from '../../accepted-commands/runtime/project-commands'
import { agentRuntimeConfigPath, validateProjectChecks, type ProjectChecks } from '../../agent-runtime/runtime/agent-runtime-settings'
import { readProjectCaps, writeProjectCap, type ProjectCapKey } from '../../execution/adapters/budget-storage'
import { createProjectSettingsService, type ProjectSettings } from '../../project-settings'
import { createSqliteProjectSettingsRepository } from '../../project-settings/adapters/sqlite'
import { SPEC_RULE_NAMES } from '../../specs/domain/spec-record'
import { readProjectSpecRuleOverrides, writeProjectSpecRule } from '../../specs/runtime/spec-record-store'
import { TERMINAL_SETTINGS_KEYS, getProjectOverride, patchProjectOverride } from '../../terminals/runtime/terminal-settings'
import type { Json, JsonObject } from '../domain/contract'
import { sameContent } from '../domain/merge'
import { TERMINAL_OF_THIS_COMPUTER } from './app-preferences'
import { isObject, keptValues, own, withKept, type KeptValue } from './kept-values'
import { eachText, keepingLocal, portableText, type PortablePaths } from './portable'

export type ConfigurationKind = 'settings' | 'rules' | 'instructions'
export const CONFIGURATION_KINDS: readonly ConfigurationKind[] = ['settings', 'rules', 'instructions']
export interface ProjectConfigurationDeps {
  project: () => { slug: string; path: string }
  projectHome: string
  db: DbInstance
  /** Its checks, and which of them this computer may run. */
  commands: ProjectCommands
  repositories: () => ProjectRepository[]
  updateRepository: (id: string, patch: Partial<ProjectRepositoryInput>) => void
  /** Settings that say something else now: what the routes do after the same change. */
  settingsChanged: (keys: string[]) => void
  instructionsChanged: () => void
  /** The id every computer calls a repository of this one by, and the way back: undefined when it is not here. */
  sharedOf: (localId: string) => string
  localOf: (sharedId: string) => string | undefined
  portable: PortablePaths
}
/**
 * Undefined for what is not there. What is there and cannot be read now (too many files open, the disk) throws, and
 * whoever asked asks again: taken for something deleted, it would be deleted everywhere.
 */
export function ifThere<T>(read: () => T): T | undefined {
  try { return read() } catch (error) { if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined; throw error }
}

const KEPT_KEY = 'cloud.kept_settings'
/** `commands`: those this computer cannot run (a repository it does not have), with their place in the list. `names`: variables a command needs whose value is only on another computer. */
interface Kept extends Partial<Record<ConfigurationKind, KeptValue[]>> { commands?: Array<{ list: CheckList; at: number; value: Json }>; names?: Array<{ list: CheckList; at: number; command: JsonObject; names: string[] }> }

/** Which class of work may run at once depends on the computer: it does not travel. */
type SharedSettings = Omit<ProjectSettings, 'executionSlots'>
const DEFAULTS: SharedSettings = {
  integrationBranch: '', worktreeEnvPassthrough: [], allowSubagents: true, subagentRuntime: null, agentEnvMode: 'inherit', agentAuditRetentionDays: 30,
  worktreeEnvFiles: false, agentMcpServers: { mode: 'app' }, sessionRenewal: null,
}
const CAPS: readonly ProjectCapKey[] = ['day', 'week', 'month']
/** The parts of each document that are set one by one. A rule, a limit or a list is one value. */
const inParts = (at: string[]): boolean => at.length === 1 ? ['settings', 'budgets', 'terminal', 'repositories'].includes(at[0]!) : at.length === 2 && at[0] === 'repositories'

const refuse = (): never => { throw new Error('not valid here') }
const part = (content: Json | undefined, key: string): JsonObject => { const value = own(content, key); return isObject(value) ? value : {} }
const filled = (parts: JsonObject): JsonObject => Object.fromEntries(Object.entries(parts).filter(([, value]) => Object.keys(value as object).length))

export function createProjectConfiguration(deps: ProjectConfigurationDeps) {
  const { db } = deps
  const service = createProjectSettingsService(createSqliteProjectSettingsRepository(db))
  const instructions = createFileAgentInstructionsStore(deps.project().slug, path.resolve(deps.projectHome, '..', '..', '..'))
  /** What was kept may be good since: Specrails was updated, or the project has one repository more. It is tried once. */
  const tried = new Set<ConfigurationKind>()
  /** Repositories that have just come: how they are set is what the cloud says, but for what somebody has already set here. */
  let arrived: readonly string[] = []

  const kept = (): Kept => { const row = db.prepare('SELECT value FROM queue_state WHERE key = ?').get(KEPT_KEY) as { value: string } | undefined; try { return row ? JSON.parse(row.value) as Kept : {} } catch { return {} } }
  function keep(change: Kept): void {
    const next = Object.fromEntries(Object.entries({ ...kept(), ...change }).filter(([, list]) => list.length))
    if (Object.keys(next).length) db.prepare('INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, ?)').run(KEPT_KEY, JSON.stringify(next))
    else db.prepare('DELETE FROM queue_state WHERE key = ?').run(KEPT_KEY)
  }

  // ── Settings, limits and repositories ────────────────────────────────────────────────────

  const workspacesOf = (repository: ProjectRepository): string[] => (repository.workspacePaths ?? (repository.workspacePath ? [repository.workspacePath] : []))
    .map(folder => path.relative(repository.path, folder).split(path.sep).join('/')).filter(Boolean)
  const describe = (repository: ProjectRepository): JsonObject => {
    const workspacePaths = workspacesOf(repository)
    return { ...(repository.integrationBranch ? { integrationBranch: repository.integrationBranch } : {}), ...(repository.pushAfterLocalMerge ? { pushAfterLocalMerge: true } : {}), ...(workspacePaths.length ? { workspacePaths } : {}) }
  }
  function settingsHere(): JsonObject {
    const settings = service.getSettings() as unknown as JsonObject
    return filled({
      settings: Object.fromEntries(Object.entries(DEFAULTS).flatMap(([key, comes]) => sameContent(settings[key], comes as Json) ? [] : [[key, settings[key]!]])),
      budgets: Object.fromEntries(Object.entries(readProjectCaps(db)).filter(([, value]) => value !== null)),
      terminal: Object.fromEntries(Object.entries(getProjectOverride(db)).filter(([field]) => !TERMINAL_OF_THIS_COMPUTER.has(field))) as JsonObject,
      repositories: filled(Object.fromEntries(deps.repositories().map(repository => [deps.sharedOf(repository.id), describe(repository)]))),
    })
  }
  function applySettings(wanted: JsonObject): string[] {
    const before = settingsHere(), changed = new Set<string>()
    const set = (name: string, here: Json | undefined, value: Json | undefined, apply: () => void): void => {
      if (sameContent(here, value)) return
      try { apply(); changed.add(name) } catch { /* it stays as it was here, and is kept */ }
    }
    for (const [key, comes] of Object.entries(DEFAULTS)) {
      const value = part(wanted, 'settings')[key] ?? comes as Json
      set(key, part(before, 'settings')[key] ?? comes as Json, value, () => { service.updateSettings({ [key]: key !== 'subagentRuntime' || !isObject(value) || hasAdapter(String(value.provider)) ? value : refuse() }) })
    }
    for (const key of CAPS) {
      const value = part(wanted, 'budgets')[key]
      set('budgets', part(before, 'budgets')[key], value, () => writeProjectCap(db, key, value === undefined ? null : typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : refuse()))
    }
    for (const field of TERMINAL_SETTINGS_KEYS) {
      const value = part(wanted, 'terminal')[field]
      if (!TERMINAL_OF_THIS_COMPUTER.has(field)) set('terminal', part(before, 'terminal')[field], value, () => { patchProjectOverride(db, { [field]: value ?? null }) })
    }
    for (const repository of deps.repositories()) {
      const there = part(part(wanted, 'repositories'), deps.sharedOf(repository.id)), here = describe(repository)
      const change = (key: string, patch: () => Partial<ProjectRepositoryInput>): void => set('repositories', here[key], there[key], () => deps.updateRepository(repository.id, patch()))
      change('integrationBranch', () => ({ integrationBranch: (there.integrationBranch ?? null) as string | null }))
      change('pushAfterLocalMerge', () => ({ pushAfterLocalMerge: typeof (there.pushAfterLocalMerge ?? false) === 'boolean' ? there.pushAfterLocalMerge === true : refuse() }))
      change('workspacePaths', () => there.workspacePaths === undefined ? { workspacePath: null, workspacePaths: null } : { workspacePaths: there.workspacePaths as string[] })
    }
    return [...changed]
  }

  // ── Checks ───────────────────────────────────────────────────────────────────────────────
  // A command travels with the names of its variables and never with their values: each computer keeps its own. Its paths
  // are told from the folder it runs in, and one outside the project stays as it is: only the person knows what it is there.
  // What is written in its arguments is part of the command and travels: a secret belongs in a variable.

  type Command = Record<string, unknown> & { env?: Record<string, string> }
  interface Placed { list: CheckList; at: number; shared: JsonObject; command: Command }
  const nameless = ({ env: _env, ...command }: Record<string, unknown>): JsonObject => command as JsonObject
  const outgoing = (command: Command, more: readonly string[] = []): JsonObject => {
    const names = [...new Set([...Object.keys(command.env ?? {}), ...more])].sort()
    return { ...eachText(nameless(command), (text, key, from) => key === 'repositoryId' ? deps.sharedOf(text) : portableText(deps.portable, text, key, from)) as JsonObject, ...(names.length ? { env: names } : {}) }
  }
  const says = (command: JsonObject): Json => [command.repositoryId ?? null, command.command ?? null, command.args ?? null, command.cwd ?? null]
  /** The same command in another version of the lists: by its key, by what it runs, or still in its place running the same program. */
  const counterpart = <T extends { list: CheckList; at: number }>(command: JsonObject, list: CheckList, at: number, others: readonly T[], of: (other: T) => JsonObject): T | undefined =>
    others.find(other => command.key !== undefined && of(other).key === command.key) ?? others.find(other => sameContent(says(of(other)), says(command)))
      ?? others.find(other => other.list === list && other.at === at && of(other).repositoryId === command.repositoryId && of(other).command === command.command)
  const placed = (checks: ProjectChecks): Placed[] => CHECK_LISTS.flatMap(list => (checks[list] ?? []).map((command, at) => ({ list, at, command: { ...command }, shared: outgoing({ ...command }) })))
  /**
   * The last ones that anybody wrote, also when they are still to be accepted here: the other computers are told those, or
   * this one would put its own back everywhere. Undefined when the file cannot be read: what it says is not known, which is not that it says nothing.
   */
  function checksHere(): Placed[] | undefined { try { return placed(deps.commands.published()) } catch { return undefined } }
  function readChecks(known: Json | undefined): JsonObject {
    const here = checksHere(), { commands = [], names = [] } = kept()
    if (!here) return part(known, 'checks')
    return filled(Object.fromEntries(CHECK_LISTS.map(list => {
      const all: Json[] = here.filter(item => item.list === list).map(({ at, command, shared }) => outgoing(command, counterpart(shared, list, at, names, item => item.command)?.names))
      for (const { at, value } of commands.filter(item => item.list === list).sort((a, b) => a.at - b.at)) all.splice(at, 0, value)
      return [list, all]
    })))
  }
  /** Undefined: this computer has nowhere to run it, or does not understand it. */
  function incoming(value: Json, before: Placed | undefined): Command | undefined {
    if (!isObject(value) || typeof value.repositoryId !== 'string' || (value.env !== undefined && !Array.isArray(value.env))) return undefined
    const repositoryId = deps.localOf(value.repositoryId), names = (value.env ?? []) as Json[]
    if (repositoryId === undefined) return undefined
    const env = Object.fromEntries(Object.entries(before?.command.env ?? {}).filter(([name]) => names.includes(name)))
    const command = before ? keepingLocal(nameless(before.command), nameless(before.shared), nameless(value)) : nameless(value)
    // No shell reads it: the home of the person is put back here.
    return { ...eachText(command, text => text.startsWith('~/') ? path.join(os.homedir(), text.slice(2)) : text) as JsonObject, repositoryId, ...(Object.keys(env).length ? { env } : {}) }
  }
  /** `from`: the computer that wrote them. They are used at once when all of their commands are accepted here, and wait for the person otherwise. */
  function applyChecks(wanted: JsonObject, from: string | undefined): string[] {
    // The ones that wait may have values that only this computer knows. A command kept for want of its repository may have it now.
    const mayRunNow = kept().commands?.some(({ value }) => deps.localOf(String(own(value, 'repositoryId'))) !== undefined)
    if (deps.commands.waiting() && !mayRunNow && sameContent(filled(Object.fromEntries(CHECK_LISTS.map(list => [list, wanted[list] ?? []]))), readChecks(undefined))) return []
    let here: Placed[]
    try { here = placed(deps.commands.inUse()) } catch { return [] }
    const came: Record<string, string> = {}, next: Record<CheckList, Command[]> = { verification: [], setup: [] }, commands: NonNullable<Kept['commands']> = [], names: NonNullable<Kept['names']> = []
    for (const list of CHECK_LISTS) for (const [at, value] of (Array.isArray(wanted[list]) ? wanted[list] : []).entries()) {
      const before = isObject(value) ? counterpart(value, list, at, here, item => item.shared) : undefined, command = incoming(value, before)
      try { if (!command) refuse(); validateProjectChecks({ ...next, [list]: [...next[list], command] }) } catch { commands.push({ list, at, value }); continue }
      const missing = ((value as JsonObject).env as string[] | undefined ?? []).filter(name => !Object.hasOwn(command!.env ?? {}, name))
      if (missing.length) names.push({ list, at: next[list].length, command: nameless(value as JsonObject), names: missing })
      came[commandHash(command as unknown as RunnableCommand)] = commandHash(value as unknown as RunnableCommand)
      next[list].push(command!)
    }
    return db.transaction(() => {
      keep({ commands, names })
      const checks = { verification: next.verification, ...(next.setup.length ? { setup: next.setup } : {}) } as unknown as ProjectChecks
      return deps.commands.offer(checks, from === undefined ? undefined : { computer: from }, came) ? ['checks'] : []
    })()
  }

  // ── The documents ────────────────────────────────────────────────────────────────────────

  const rulesFile = path.join(deps.projectHome, 'spec-rules.json')
  /** Undefined when the file is broken: the same as with the checks. */
  function rulesHere(): JsonObject | undefined {
    const text = ifThere(() => fs.readFileSync(rulesFile, 'utf8'))
    try { if (text !== undefined && !isObject(JSON.parse(text))) return undefined } catch { return undefined }
    return readProjectSpecRuleOverrides(deps.projectHome) as unknown as JsonObject
  }
  const outgoingText = (value: JsonObject): JsonObject => eachText(value, text => deps.portable(text)) as JsonObject
  const instructionsHere = (): JsonObject => { const { text } = instructions.read(); return text ? { text } : {} }
  /** What this computer has of it, as it travels. */
  const here = (kind: ConfigurationKind): JsonObject => kind === 'settings' ? settingsHere() : outgoingText(kind === 'rules' ? rulesHere() ?? {} : instructionsHere())
  function current(kind: ConfigurationKind, known: Json | undefined): JsonObject {
    if (kind === 'rules' && !rulesHere()) return isObject(known) ? known : {}
    const content = withKept(here(kind), kept()[kind] ?? [])
    if (kind !== 'settings') return content
    // A repository that is not in the project here is still in it for the others, set as they have it.
    const set = part(content, 'repositories'), elsewhere = Object.entries(part(known, 'repositories')).filter(([id]) => deps.localOf(id) === undefined || arrived.includes(id))
    return { ...content, ...filled({ repositories: { ...set, ...Object.fromEntries(elsewhere.map(([id, said]) => [id, isObject(said) ? { ...said, ...part(set, id) } : said])) }, checks: readChecks(known) }) }
  }

  function write(kind: ConfigurationKind, content: Json, from?: string): void {
    const { checks, ...wanted } = isObject(content) ? content : {}
    if (kind === 'settings') {
      const changed = [...applySettings(wanted), ...applyChecks(isObject(checks) ? checks : {}, from)]
      if (changed.length) deps.settingsChanged(changed)
    } else if (kind === 'rules') {
      const before = rulesHere() ?? {}, travelled = outgoingText(before)
      const changed = SPEC_RULE_NAMES.filter(rule => {
        if (sameContent(travelled[rule], wanted[rule])) return false
        try { writeProjectSpecRule(deps.projectHome, rule, wanted[rule] === undefined ? undefined : keepingLocal(before[rule], travelled[rule], wanted[rule]!)); return true } catch { return false }
      })
      if (changed.length) deps.settingsChanged(['rules'])
    } else if (!sameContent(here(kind).text ?? '', wanted.text ?? '')) {
      try { instructions.write(normalizeAgentInstructions(wanted.text ?? '')); deps.instructionsChanged() } catch { /* longer than this version accepts: kept */ }
    }
    keep({ [kind]: keptValues(wanted, here(kind), inParts) })
  }

  return {
    /** Undefined while nothing is set and the cloud has nothing of it. */
    read(kind: ConfigurationKind, known: Json | undefined): JsonObject | undefined {
      if (!tried.has(kind)) {
        tried.add(kind)
        const left = kept()
        if (left[kind]?.length || (kind === 'settings' && (left.commands?.length || left.names?.length || arrived.length))) write(kind, current(kind, known))
        if (kind === 'settings') arrived = []
      }
      const content = current(kind, known)
      if (Object.keys(content).length) return content
      return known === undefined || known === null ? undefined : kind === 'instructions' ? { text: '' } : {}
    },
    write,
    /** There may be room now for something that was kept, or that was set before a repository was taken out of the project here. */
    tryAgain: (repositories: readonly string[]): void => { tried.clear(); arrived = repositories },
    /** The variables of its checks that have no value here: neither came with the command, nor has the person given one since. */
    unset(): string[] {
      const here = checksHere() ?? []
      return [...new Set((kept().names ?? []).flatMap(item => {
        const mine = here.find(({ list, at, shared }) => counterpart(shared, list, at, [item], ({ command }) => command))
        return item.names.filter(name => mine && !Object.hasOwn(mine.command.env ?? {}, name))
      }))].sort()
    },
    /** Changes when any of the documents may have. */
    version(): string {
      const stats = [agentRuntimeConfigPath(deps.project()), rulesFile, instructions.file].map(file => { const stat = fs.statSync(file, { throwIfNoEntry: false }); return stat ? `${stat.mtimeMs}:${stat.size}` : '' })
      return JSON.stringify([stats, db.prepare("SELECT key, value FROM queue_state WHERE key LIKE 'config.%' OR key IN (?, ?) ORDER BY key").all(KEPT_KEY, WAITING_CHECKS_KEY), db.prepare('SELECT key, value FROM terminal_settings_override ORDER BY key').all(),
        deps.repositories().map(repository => [repository.id, describe(repository)])])
    },
  }
}
