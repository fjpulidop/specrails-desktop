/**
 * Carrying the person's own Claude Code user scope into the directories
 * Specrails sessions run in. Claude sessions start with `--setting-sources
 * project,local` (Core's argv), which turns the user scope off; these are the
 * project/local places Claude still reads (verified on Claude Code 2.1.337):
 * - `.claude/settings.local.json`: their hooks (chained beside Specrails'
 *   policy hook, never replacing it) and their enabled plugins;
 * - `.claude/{skills,agents,commands}/<name>`: links to their own entries
 *   (copies of a single file, where Windows lets them link none), at the
 *   lowest priority (a project entry of the same name wins);
 * - `.claude/rules/specrails-user-instructions.md`: their CLAUDE.md with its
 *   `@imports` inlined (a linked CLAUDE.md would lose relative imports).
 *
 * Two kinds of directory: the app-owned mission cwd (a sidecar records what
 * was carried) and an Intent worktree (the worktree overlay records it in its
 * manifest, and the next full overlay pass removes it, so hand-off and rails
 * run on Specrails' baseline). Synchronous on purpose: it runs at a turn's
 * start, where no async gap may precede the spawn. Never throws.
 */
import fs from 'fs'
import path from 'path'
import type { ProviderUserEnvironment } from '../../../providers/types'
import { updateClaudeLocalSettings } from '../../agent-policy'
import { fileDigest, linkEntry } from '../../../util/link-entry'
import { applyUserScopeOverlay, type OverlayUserScope, type UserScopeOverlayResult } from '../../../worktree-overlay'
import {
  CARRIED_CHILDREN,
  USER_INSTRUCTIONS_RULE,
  carriedClaudeSettings,
  memoryImports,
  mergeCarriedSettings,
  parseCarriedSettings,
  stripCarriedSettings,
  userInstructionsRule,
  type CarriedLocalSettings,
} from '../domain'
import { personHome, providerConfigHome, type EnvironmentLocation, type EnvironmentProvider } from './detect'

/** What one turn carries from the person's user scope. */
interface CarriedScope {
  root: string
  children: readonly string[]
  settings: CarriedLocalSettings | null
  /** The instructions rule body; null when they have no CLAUDE.md. */
  instructions: string | null
}

const MAX_MEMORY_FILE = 64 * 1024
const MAX_MEMORY_TOTAL = 128 * 1024
/** Claude Code follows imports five levels deep. */
const MAX_IMPORT_DEPTH = 5

function readSmallText(file: string, budget: { left: number }): string | null {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > MAX_MEMORY_FILE || stat.size > budget.left) return null
    const text = fs.readFileSync(file, 'utf8')
    budget.left -= text.length
    return text
  } catch {
    return null
  }
}

/** A memory file with its `@imports` inlined after it, in order (cycles and missing files skipped). */
export function renderMemoryFile(file: string, home: string, seen = new Set<string>(), depth = 0, budget = { left: MAX_MEMORY_TOTAL }): string | null {
  const resolved = path.resolve(file)
  if (seen.has(resolved)) return null
  seen.add(resolved)
  const text = readSmallText(resolved, budget)
  if (text === null) return null
  const parts = [text.trimEnd()]
  if (depth < MAX_IMPORT_DEPTH) {
    for (const target of memoryImports(text)) {
      const next = target.startsWith('~/') ? path.join(home, target.slice(2)) : path.isAbsolute(target) ? target : path.resolve(path.dirname(resolved), target)
      const inlined = renderMemoryFile(next, home, seen, depth + 1, budget)
      if (inlined) parts.push(inlined)
    }
  }
  return parts.join('\n\n')
}

function readJsonSync(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown } catch { return null }
}

/** The overlay's view of a provider's user scope (authentication and removal in every full pass). */
export function overlayUserScope(environment: ProviderUserEnvironment | undefined, location: EnvironmentLocation = {}): OverlayUserScope | undefined {
  if (!environment || environment.sessions !== 'carried' || environment.format !== 'claude-code') return undefined
  return { root: providerConfigHome(environment, location), children: CARRIED_CHILDREN }
}

/** Read what a turn carries now. Null when the provider reads its user scope natively. */
export function readCarriedScope(environment: ProviderUserEnvironment | undefined, location: EnvironmentLocation = {}): CarriedScope | null {
  const scope = overlayUserScope(environment, location)
  if (!scope) return null
  const memory = renderMemoryFile(path.join(scope.root, 'CLAUDE.md'), personHome(location))
  return {
    ...scope,
    settings: carriedClaudeSettings(readJsonSync(path.join(scope.root, 'settings.json'))),
    instructions: memory && memory.trim() ? userInstructionsRule('~/.claude/CLAUDE.md', memory) : null,
  }
}

// ─── App-owned directories (the mission cwd) ─────────────────────────────────

/** Sidecar in an app-owned dir: exactly what was carried there last. */
export const APP_OWNED_SIDECAR = '.claude/specrails-user-environment.json'

/** `copies`: what could not be linked, with the digest of what was copied. */
interface Sidecar { carried: CarriedLocalSettings | null; links: string[]; copies: Record<string, string>; rule: boolean }

const isCarriedRel = (rel: string): boolean => !rel.split('/').includes('..')

function readSidecar(dir: string): Sidecar {
  const raw = readJsonSync(path.join(dir, ...APP_OWNED_SIDECAR.split('/')))
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  return {
    carried: parseCarriedSettings(record.carried),
    links: Array.isArray(record.links) ? record.links.filter((rel): rel is string => typeof rel === 'string' && isCarriedRel(rel)) : [],
    copies: record.copies && typeof record.copies === 'object' && !Array.isArray(record.copies)
      ? Object.fromEntries(Object.entries(record.copies).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && isCarriedRel(entry[0])))
      : {},
    rule: record.rule === true,
  }
}

interface CarryResult {
  linked: number
  settings: 'carried' | 'none' | 'not-managed'
  instructions: boolean
  warnings: string[]
}

/**
 * Carry `scope` into an app-owned directory (null removes what an earlier
 * turn carried). Only Desktop writes there: entries are recognised by the
 * sidecar, never by guessing, and what is neither a link nor an unchanged copy
 * of ours is never replaced.
 */
export function carryIntoAppOwnedDir(dir: string, scope: CarriedScope | null): CarryResult {
  const result: CarryResult = { linked: 0, settings: 'none', instructions: false, warnings: [] }
  const previous = readSidecar(dir)
  const links: string[] = []
  const copies: Record<string, string> = {}
  const isOurCopy = (rel: string, dest: string): boolean => rel in previous.copies && fileDigest(dest) === previous.copies[rel]
  const wanted = new Set<string>()
  if (scope) {
    for (const child of scope.children) {
      let names: string[]
      try { names = fs.readdirSync(path.join(scope.root, child)).filter((name) => !name.startsWith('.')).sort() } catch { continue }
      for (const name of names) {
        const rel = `.claude/${child}/${name}`
        const dest = path.join(dir, '.claude', child, name)
        const source = path.join(scope.root, child, name)
        wanted.add(rel)
        let current: string | null = null
        try { current = fs.lstatSync(dest).isSymbolicLink() ? path.resolve(path.dirname(dest), fs.readlinkSync(dest)) : 'other' } catch { /* absent */ }
        if (current === path.resolve(source)) { links.push(rel); continue }
        if (current !== null && !(current === 'other' ? isOurCopy(rel, dest) : previous.links.includes(rel))) continue // not ours: left alone
        // A copy follows the file it is of.
        if (current === 'other' && fileDigest(source) === previous.copies[rel]) { copies[rel] = previous.copies[rel]!; continue }
        try {
          if (current !== null) fs.unlinkSync(dest)
          fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
          if (linkEntry(source, dest) === 'link') links.push(rel)
          else copies[rel] = fileDigest(dest) ?? ''
        } catch (error) {
          result.warnings.push(`failed to link ${rel}: ${(error as Error).message}`)
        }
      }
    }
  }
  for (const rel of previous.links) {
    if (wanted.has(rel) && links.includes(rel)) continue
    const dest = path.join(dir, ...rel.split('/'))
    try { if (fs.lstatSync(dest).isSymbolicLink()) fs.unlinkSync(dest) } catch { /* gone */ }
  }
  for (const rel of Object.keys(previous.copies)) {
    const dest = path.join(dir, ...rel.split('/'))
    try { if (!(rel in copies) && fs.lstatSync(dest).isFile() && isOurCopy(rel, dest)) fs.unlinkSync(dest) } catch { /* gone */ }
  }
  const copied = Object.keys(copies).length
  result.linked = links.length + copied

  // The instructions rule.
  const rule = path.join(dir, '.claude', 'rules', USER_INSTRUCTIONS_RULE)
  try {
    if (scope?.instructions) {
      let current: string | null = null
      try { current = fs.readFileSync(rule, 'utf8') } catch { /* absent */ }
      if (current !== scope.instructions) {
        fs.mkdirSync(path.dirname(rule), { recursive: true, mode: 0o700 })
        fs.writeFileSync(rule, scope.instructions, { mode: 0o600 })
      }
      result.instructions = true
    } else if (previous.rule) {
      fs.rmSync(rule, { force: true })
    }
  } catch (error) {
    result.warnings.push(`failed to write the instructions rule: ${(error as Error).message}`)
  }

  // Hooks and enabled plugins, beside the policy hook and the connectors' deny-list.
  const next = scope?.settings ?? null
  try {
    updateClaudeLocalSettings(dir, (settings) => mergeCarriedSettings(stripCarriedSettings(settings, previous.carried), next))
    result.settings = next ? 'carried' : 'none'
  } catch (error) {
    result.warnings.push(`failed to carry settings: ${(error as Error).message}`)
  }

  const sidecar = path.join(dir, ...APP_OWNED_SIDECAR.split('/'))
  try {
    if (!next && result.linked === 0 && !result.instructions) fs.rmSync(sidecar, { force: true })
    else {
      fs.mkdirSync(path.dirname(sidecar), { recursive: true, mode: 0o700 })
      fs.writeFileSync(sidecar, `${JSON.stringify({ carried: next, links, ...(copied ? { copies } : {}), rule: result.instructions }, null, 2)}\n`, { mode: 0o600 })
    }
  } catch (error) {
    result.warnings.push(`failed to record the carried setup: ${(error as Error).message}`)
  }
  return result
}

// ─── Intent worktrees ────────────────────────────────────────────────────────

/** Carry `scope` into an Intent worktree through the overlay (null removes it). */
export function carryIntoWorktree(dir: string, providerDir: string, root: OverlayUserScope, scope: CarriedScope | null): UserScopeOverlayResult {
  return applyUserScopeOverlay(dir, {
    providerDir,
    scope: root,
    carry: scope !== null,
    settings: scope?.settings ?? null,
    instructions: scope?.instructions ?? null,
  })
}

// ─── Composition ─────────────────────────────────────────────────────────────

interface UserEnvironmentCarrierOptions extends EnvironmentLocation {
  provider: (providerId: string) => (EnvironmentProvider & { projectDirName: string }) | null
  /** App setting (default on). */
  enabled: () => boolean
  log?: (message: string) => void
}

/** Prepares a session directory before a turn: carries (or removes) the person's user scope. */
export class UserEnvironmentCarrier {
  constructor(private readonly options: UserEnvironmentCarrierOptions) {}

  private plan(providerId: string): { root: OverlayUserScope; providerDir: string; scope: CarriedScope | null } | null {
    let provider
    try { provider = this.options.provider(providerId) } catch { return null }
    const root = overlayUserScope(provider?.userEnvironment, this.options)
    if (!provider || !root) return null
    return { root, providerDir: provider.projectDirName, scope: this.options.enabled() ? readCarriedScope(provider.userEnvironment, this.options) : null }
  }

  /** The app-owned mission cwd. */
  missionCwd(providerId: string, dir: string): CarryResult | null {
    try {
      const plan = this.plan(providerId)
      if (!plan) return null
      const result = carryIntoAppOwnedDir(dir, plan.scope)
      if (result.warnings.length) this.options.log?.(`[user-environment] ${dir}: ${result.warnings.join('; ')}`)
      return result
    } catch (error) {
      this.options.log?.(`[user-environment] not carried into ${dir}: ${(error as Error).message}`)
      return null
    }
  }

  /** An Intent session's worktree. */
  worktree(providerId: string, dir: string): UserScopeOverlayResult | null {
    try {
      const plan = this.plan(providerId)
      if (!plan) return null
      const result = carryIntoWorktree(dir, plan.providerDir, plan.root, plan.scope)
      if (result.warnings.length) this.options.log?.(`[user-environment] ${dir}: ${result.warnings.join('; ')}`)
      return result
    } catch (error) {
      this.options.log?.(`[user-environment] not carried into ${dir}: ${(error as Error).message}`)
      return null
    }
  }
}
