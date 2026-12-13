/**
 * Reading the person's own provider configuration, read-only: config homes,
 * instruction files, settings, MCP server maps, skill / command / sub-agent
 * directories, installed plugins and hooks. Only names and counts leave this
 * file; contents and values are parsed in place and dropped. Every read is
 * best effort (a missing or unreadable file is an empty scope).
 */
import { promises as fsp } from 'fs'
import os from 'os'
import path from 'path'
import type { ProviderUserEnvironment } from '../../../providers/types'
import {
  addHooks,
  claudeConflicts,
  claudeLocalScopeServers,
  claudeSettingsSummary,
  codexConfigSummary,
  codexConflicts,
  emptyScope,
  enabledClaudePlugins,
  hookSummary,
  installedClaudePlugins,
  jsonMcpServerNames,
  namedCount,
  type EnvironmentConflict,
  type ProviderDefaults,
  type ProviderEnvironmentView,
  type ScopeInventory,
  type UserEnvironmentView,
} from '../domain'

/** The provider facts the inventory needs (a `ProviderAdapter` satisfies it). */
export interface EnvironmentProvider {
  id: string
  displayName: string
  userEnvironment?: ProviderUserEnvironment
}

export interface EnvironmentLocation {
  env?: NodeJS.ProcessEnv
  /** The person's home directory. */
  home?: () => string
}

export interface UserEnvironmentDetectorOptions extends EnvironmentLocation {
  providers: () => readonly EnvironmentProvider[]
  /** App setting: carry the person's setup into Specrails sessions. */
  carry: () => boolean
  /** Whether one of their MCP servers is off for Specrails sessions (Settings ▸ Connectors, a project's own list). */
  offInSpecrails?: (providerId: string, projectId: string | null) => (name: string) => boolean
  /** Directories that make up a project's own scope (the repository, its relocated workspace). */
  projectRoots?: (projectId: string) => readonly string[] | null
  now?: () => Date
}

/**
 * The person's home directory. Real tool homes are not Specrails data: an
 * isolated dev profile (`SPECRAILS_REGISTRY_HOME`) still reads the person's
 * own `~/.claude` and `~/.codex` (util/specrails-home.ts). Tests inject it.
 */
export function personHome(location: EnvironmentLocation = {}): string {
  return (location.home ?? (() => os.homedir()))()
}

/** The provider's config home: `$<homeEnv>`, else `<home>/<homeDir>`. */
export function providerConfigHome(environment: ProviderUserEnvironment, location: EnvironmentLocation = {}): string {
  const env = location.env ?? process.env
  return env[environment.homeEnv]?.trim() || path.join(personHome(location), environment.homeDir)
}

/** `~`-relative display path (never more of the home path than needed). */
function displayPath(target: string, home: string): string {
  const relative = path.relative(home, target)
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? `~/${relative.split(path.sep).join('/')}` : target
}

async function readText(file: string): Promise<string | null> {
  try { return await fsp.readFile(file, 'utf-8') } catch { return null }
}

async function readJson(file: string): Promise<unknown> {
  const text = await readText(file)
  if (text === null) return null
  try { return JSON.parse(text) as unknown } catch { return null }
}

async function exists(file: string): Promise<boolean> {
  try { await fsp.access(file); return true } catch { return false }
}

async function isDirectory(dir: string): Promise<boolean> {
  try { return (await fsp.stat(dir)).isDirectory() } catch { return false }
}

async function entries(dir: string): Promise<Array<{ name: string; dir: boolean }>> {
  try {
    const list = await fsp.readdir(dir, { withFileTypes: true })
    const out: Array<{ name: string; dir: boolean }> = []
    for (const entry of list) {
      if (entry.name.startsWith('.')) continue
      // Follow links (a linked skill directory is still a skill).
      const full = path.join(dir, entry.name)
      out.push({ name: entry.name, dir: entry.isDirectory() || (entry.isSymbolicLink() && await isDirectory(full)) })
    }
    return out
  } catch {
    return []
  }
}

/** Skills: `<dir>/<name>/SKILL.md`. */
async function skillNames(dir: string, skip: (name: string) => boolean = () => false): Promise<string[]> {
  const names: string[] = []
  for (const entry of await entries(dir)) {
    if (entry.dir && !skip(entry.name) && await exists(path.join(dir, entry.name, 'SKILL.md'))) names.push(entry.name)
  }
  return names
}

/** Markdown definitions (commands, agents), nested folders included (their names stay the file names). */
async function definitionNames(dir: string, extension: string, skip: (rel: string) => boolean = () => false, depth = 0): Promise<string[]> {
  if (depth > 3) return []
  const names: string[] = []
  for (const entry of await entries(dir)) {
    if (skip(entry.name)) continue
    if (entry.dir) names.push(...await definitionNames(path.join(dir, entry.name), extension, () => false, depth + 1))
    else if (entry.name.endsWith(extension)) names.push(entry.name.slice(0, -extension.length))
  }
  return names
}

/** Specrails' own framework entries in a project (`sr-*` agents, `/specrails:*` commands, helper roles): not the person's setup. */
const specrailsOwned = (name: string) => /^(?:sr-|custom-sr-|specrails)/.test(name)

interface ScopeRead {
  scope: ScopeInventory
  defaults: ProviderDefaults
  conflicts: EnvironmentConflict[]
}

type OffFilter = (name: string) => boolean

async function claudeUserScope(home: string, configHome: string, env: NodeJS.ProcessEnv, carry: boolean, off: OffFilter, projectRoots: readonly string[]): Promise<ScopeRead & { detected: boolean }> {
  const claudeJsonFile = env.CLAUDE_CONFIG_DIR?.trim() ? path.join(configHome, '.claude.json') : path.join(home, '.claude.json')
  const [settingsRaw, claudeJson, installed, instructions, skills, agents, commands] = await Promise.all([
    readJson(path.join(configHome, 'settings.json')),
    readJson(claudeJsonFile),
    readJson(path.join(configHome, 'plugins', 'installed_plugins.json')),
    exists(path.join(configHome, 'CLAUDE.md')),
    skillNames(path.join(configHome, 'skills')),
    definitionNames(path.join(configHome, 'agents'), '.md'),
    definitionNames(path.join(configHome, 'commands'), '.md'),
  ])
  const settings = claudeSettingsSummary(settingsRaw)
  const installedIds = installedClaudePlugins(installed)
  const userServers = jsonMcpServerNames(claudeJson)
  const honoredServers = userServers.filter((name) => !off(name) && name.trim().toLowerCase() !== 'specrails')
  return {
    detected: await isDirectory(configHome),
    scope: {
      instructions,
      mcpServers: namedCount(honoredServers),
      skills: namedCount(skills),
      commands: namedCount(commands),
      agents: namedCount(agents),
      plugins: namedCount(settings.enabledPlugins.filter((id) => installedIds.has(id))),
      hooks: settings.hooks,
    },
    defaults: settings.defaults,
    conflicts: claudeConflicts({
      settings,
      userServers,
      offInSpecrails: userServers.filter((name) => off(name)),
      localScopeServers: claudeLocalScopeServers(claudeJson, projectRoots),
      carry,
    }),
  }
}

async function claudeProjectScope(roots: readonly string[]): Promise<ScopeInventory> {
  const scope = emptyScope()
  const servers = new Set<string>()
  const skills = new Set<string>()
  const agents = new Set<string>()
  const commands = new Set<string>()
  const plugins = new Set<string>()
  for (const root of roots) {
    const provider = path.join(root, '.claude')
    const [instructions, mcp, shared, local, rootSkills, rootAgents, rootCommands] = await Promise.all([
      Promise.all(['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'].map((rel) => exists(path.join(root, rel)))).then((found) => found.some(Boolean)),
      readJson(path.join(root, '.mcp.json')),
      readJson(path.join(provider, 'settings.json')),
      readJson(path.join(provider, 'settings.local.json')),
      skillNames(path.join(provider, 'skills'), specrailsOwned),
      definitionNames(path.join(provider, 'agents'), '.md', specrailsOwned),
      definitionNames(path.join(provider, 'commands'), '.md', specrailsOwned),
    ])
    scope.instructions ||= instructions
    jsonMcpServerNames(mcp).forEach((name) => servers.add(name))
    rootSkills.forEach((name) => skills.add(name))
    rootAgents.filter((name) => !specrailsOwned(name)).forEach((name) => agents.add(name))
    rootCommands.forEach((name) => commands.add(name))
    for (const settings of [shared, local]) {
      scope.hooks = addHooks(scope.hooks, hookSummary(settings))
      enabledClaudePlugins(settings).forEach((id) => plugins.add(id))
    }
  }
  return { ...scope, mcpServers: namedCount(servers), skills: namedCount(skills), agents: namedCount(agents), commands: namedCount(commands), plugins: namedCount(plugins) }
}

async function codexUserScope(home: string, configHome: string, off: OffFilter): Promise<ScopeRead & { detected: boolean }> {
  const [toml, hooks, agentsMd, overrideMd, skills, sharedSkills, prompts, agents] = await Promise.all([
    readText(path.join(configHome, 'config.toml')),
    readJson(path.join(configHome, 'hooks.json')),
    exists(path.join(configHome, 'AGENTS.md')),
    exists(path.join(configHome, 'AGENTS.override.md')),
    skillNames(path.join(configHome, 'skills')),
    skillNames(path.join(home, '.agents', 'skills')),
    definitionNames(path.join(configHome, 'prompts'), '.md'),
    definitionNames(path.join(configHome, 'agents'), '.toml'),
  ])
  const config = codexConfigSummary(toml ?? '')
  return {
    detected: await isDirectory(configHome),
    scope: {
      instructions: agentsMd || overrideMd,
      mcpServers: namedCount(config.mcpServers.filter((name) => !off(name) && name.trim().toLowerCase() !== 'specrails')),
      skills: namedCount([...skills, ...sharedSkills]),
      commands: namedCount(prompts),
      agents: namedCount(agents),
      plugins: namedCount(config.plugins),
      hooks: hookSummary(hooks),
    },
    defaults: config.defaults,
    conflicts: codexConflicts({ config, offInSpecrails: config.mcpServers.filter((name) => off(name)) }),
  }
}

async function codexProjectScope(roots: readonly string[]): Promise<ScopeInventory> {
  const scope = emptyScope()
  const skills = new Set<string>()
  const agents = new Set<string>()
  const servers = new Set<string>()
  for (const root of roots) {
    const [instructions, codexSkills, sharedSkills, rootAgents, toml, hooks] = await Promise.all([
      exists(path.join(root, 'AGENTS.md')),
      skillNames(path.join(root, '.codex', 'skills'), specrailsOwned),
      skillNames(path.join(root, '.agents', 'skills'), specrailsOwned),
      definitionNames(path.join(root, '.codex', 'agents'), '.toml', specrailsOwned),
      readText(path.join(root, '.codex', 'config.toml')),
      readJson(path.join(root, '.codex', 'hooks.json')),
    ])
    scope.instructions ||= instructions
    ;[...codexSkills, ...sharedSkills].forEach((name) => skills.add(name))
    rootAgents.filter((name) => !specrailsOwned(name)).forEach((name) => agents.add(name))
    codexConfigSummary(toml ?? '').mcpServers.forEach((name) => servers.add(name))
    scope.hooks = addHooks(scope.hooks, hookSummary(hooks))
  }
  return { ...scope, skills: namedCount(skills), agents: namedCount(agents), mcpServers: namedCount(servers) }
}

/** Per provider: what Specrails sessions will honour of the person's own setup. */
export class UserEnvironmentDetector {
  constructor(private readonly options: UserEnvironmentDetectorOptions) {}

  async view(projectId: string | null = null): Promise<UserEnvironmentView> {
    const env = this.options.env ?? process.env
    const home = personHome(this.options)
    const carry = this.options.carry()
    const roots = projectId ? (this.options.projectRoots?.(projectId) ?? null) : null
    const providers: ProviderEnvironmentView[] = []
    for (const provider of this.options.providers()) {
      const environment = provider.userEnvironment
      if (!environment) continue
      const configHome = providerConfigHome(environment, this.options)
      const off = this.options.offInSpecrails?.(provider.id, projectId) ?? (() => false)
      const user = environment.format === 'claude-code'
        ? await claudeUserScope(home, configHome, env, carry, off, roots ?? [])
        : await codexUserScope(home, configHome, off)
      const project = roots && roots.length
        ? environment.format === 'claude-code' ? await claudeProjectScope(roots) : await codexProjectScope(roots)
        : null
      providers.push({
        provider: provider.id,
        displayName: provider.displayName,
        format: environment.format,
        detected: user.detected,
        home: displayPath(configHome, home),
        sessions: environment.sessions === 'native' ? 'native' : carry ? 'carried' : 'off',
        user: user.scope,
        project,
        defaults: user.defaults,
        conflicts: user.conflicts,
      })
    }
    return { detectedAt: (this.options.now?.() ?? new Date()).toISOString(), carry, providers }
  }
}
