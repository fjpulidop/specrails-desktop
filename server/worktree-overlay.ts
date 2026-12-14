/**
 * Per-run worktree overlay — materializes a project's framework surface INTO an
 * isolated rail worktree.
 *
 * Why: `git worktree add` materializes only TRACKED files. A RELOCATED project's
 * framework surface (`.claude/commands/specrails/*.md`, the `sr-*` agents,
 * skills, rules, `.mcp.json`, the seeded instruction file) lives in
 * `~/.specrails/projects/<slug>/workspace/`, NOT the repo — so a worktree spawn
 * finds no `/specrails:*` commands and the claude CLI reports
 * `Unknown command: /specrails:implement` while the loop "succeeds" through
 * verify/fix without implementing (live evidence: run 01f41203). Legacy
 * (in-repo) projects have the sibling problem for their UNTRACKED `.claude`
 * entries: present on disk in the repo, absent from the checkout.
 *
 * Sources are ORDERED roots: `sourceRoot` (the effective artifact root — the
 * workspace for relocated projects, the repo for legacy ones) plus optional
 * `fallbackSourceRoots`. Relocated launches pass the REPO as the fallback so
 * repo-resident untracked carve-outs (OpenSpec's `/opsx:*` command dirs,
 * `openspec-*` skills, user extras) reach the worktree exactly as they do for
 * legacy projects — a relocated workspace links the framework `commands/`
 * subtree, which ships only `specrails/`, so without the fallback the claude
 * CLI reports `Unknown command: /opsx:ff` inside isolated rails.
 *
 * Mechanics — a MERGE-overlay under `<worktree>/<providerDir>/`:
 *  - For each source entry missing in the worktree, SYMLINK it (dir symlink when
 *    the whole dir is absent, per-file/per-child when partially present). The
 *    checkout's own content is NEVER overwritten — tracked files always win.
 *  - Earlier roots win per entry. When SEVERAL roots contribute children to the
 *    same directory (workspace `commands/specrails` + repo `commands/opsx`),
 *    the dir is materialized as a REAL directory of per-child links — a
 *    whole-dir link to either root would hide the other's children. A prior
 *    pass's own whole-dir link is upgraded in place on resume.
 *  - `agent-memory` is linked like everything else: all runs SHARE agent memory,
 *    exactly matching the pre-isolation shared-cwd semantics (deliberate).
 *  - The providerDir ROOT itself is never linked (a real dir is created) so
 *    nested pipeline worktrees (`.claude/worktrees/**`) stay LOCAL to this
 *    worktree instead of colliding in the shared workspace. The source's
 *    `worktrees` entry is skipped for the same reason.
 *  - `.mcp.json` and the provider instruction file (CLAUDE.md / AGENTS.md /
 *    GEMINI.md) are COPIED (spawn-local), only when the checkout lacks them.
 *  - Windows: junction fallback for dirs, then a dereferencing copy (the
 *    explore-cwd precedent).
 *
 * Idempotent + resume-safe: every created entry is recorded in a manifest
 * (`.sr-rail-overlay.json`, itself overlay-owned) whose UNION across passes is
 * returned as `createdPaths`. `commitWorktree` uses those paths for its index
 * audit/reset and authoritative `git commit --only` literal exclusions, so
 * overlay scaffolding NEVER lands on the ticket branch / PR. Failures degrade
 * per entry into `warnings` (the spawn proceeds — a partial surface beats an
 * aborted rail); this function never throws.
 */
import fs from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import { hasAnyPolicyHook, mergePolicyHook, stripPolicyHook } from './modules/agent-policy'
import {
  USER_INSTRUCTIONS_RULE, mergeCarriedSettings, parseCarriedSettings, stripCarriedSettings, type CarriedLocalSettings,
} from './modules/user-environment/domain'
import { cloneCopySync } from './util/clone-copy'

const OPENSPEC_CONFIG_FILES = ['openspec/config.yaml', 'openspec/config.yml'] as const

export interface WorktreeOverlayInput {
  /** The isolated rail worktree (spawn cwd). */
  worktreePath: string
  /** Effective artifact root: the WORKSPACE for relocated projects, the repo
   *  path for legacy projects. */
  sourceRoot: string
  /** Ordered LOWER-priority roots merged after `sourceRoot` (first match wins
   *  per entry). Relocated launches pass the repo here so its untracked
   *  provider-dir entries (OpenSpec's `/opsx:*` commands, user extras) reach
   *  the worktree. Legacy launches omit it — byte-identical behaviour. */
  fallbackSourceRoots?: string[]
  /** Provider dir name (`.claude` / `.codex` / `.gemini` / `.kimi-code`). */
  providerDir: string
  /** Provider instruction filename (`CLAUDE.md` / `AGENTS.md` / `GEMINI.md`). */
  instructionsFilename: string
  /**
   * Claude only: manage `.claude/settings.local.json` as an overlay-owned COPY
   * of the sources' file with the agent policy hook merged in (see
   * server/modules/agent-policy). A string installs that hook command; null
   * manages the file without the hook (policy switched off). Undefined keeps
   * the historical behaviour (the file is linked like any other entry).
   */
  policyHookCommand?: string | null
  /**
   * The provider's user config dir and the entries an interactive session may
   * carry from it (server/modules/user-environment). A full overlay pass never
   * carries them: it authenticates what `applyUserScopeOverlay` linked and
   * removes it, with the carried local settings and instructions rule, so
   * every other run in this worktree starts from Specrails' baseline.
   * Undefined: nothing of the person's user scope is recognised.
   */
  userScope?: OverlayUserScope
}

/** The person's own provider config an interactive session carries (links under providerDir). */
export interface OverlayUserScope {
  /** The provider's user config dir (`~/.claude`, or the relocated one). */
  root: string
  /** Children of `root` linked per entry under providerDir (`skills`, `agents`, `commands`). */
  children: readonly string[]
}

export interface WorktreeOverlayResult {
  /** Worktree-relative POSIX paths of every overlay-owned entry (links, copies,
   *  the manifest) — cumulative across passes on a resumed worktree. The caller
   *  MUST enforce them as commit exclusions so they never reach the branch. */
  createdPaths: string[]
  /** Immutable cleanup proof for each returned path. Automatic worktree
   * removal must re-check these fingerprints before excluding overlay files
   * from its cleanliness inspection. */
  cleanupEvidence: OverlayCleanupEvidence[]
  /** Non-fatal, human-readable problems (entry-level failures). Non-empty means
   *  the run may be missing commands/agents — surface it to the user. */
  warnings: string[]
}

export interface OverlayCleanupEvidence {
  path: string
  kind: 'symlink' | 'file' | 'directory'
  digest: string
}

/** Overlay manifest filename (worktree root). Overlay-owned + git-excluded. */
export const OVERLAY_MANIFEST = '.sr-rail-overlay.json'

/**
 * Manifest v2 adds, per path, what the overlay itself wrote there, so release
 * can tell Specrails's own kit (regenerable, removed) from something a person
 * or an agent changed (kept in the safety archive). v1 manifests carry paths only.
 */
export const OVERLAY_MANIFEST_VERSION = 2

/** What the overlay wrote at one manifest path. */
export type OverlayManifestRecord =
  /** A link; `target` is the absolute resolved target. */
  | { kind: 'symlink'; target: string }
  /** A copied file. `json` is the parsed body of the managed local settings,
   *  so release can compare it after stripping Specrails-owned entries. */
  | { kind: 'file'; sha256: string; size: number; json?: Record<string, unknown> }
  /** A dereferencing directory copy (link fallback): its dereferenced digest. */
  | { kind: 'directory'; digest: string }

export interface OverlayManifest {
  version: number
  paths: string[]
  records: Record<string, OverlayManifestRecord>
  /** Entries `applyUserScopeOverlay` merged into the managed local settings (the person's hooks, enabled plugins). */
  carried?: CarriedLocalSettings
}

/** Claude's local settings: an overlay-managed copy when the policy hook is managed. */
export const MANAGED_LOCAL_SETTINGS = '.claude/settings.local.json'

/**
 * Desktop-generated files (session helper agents, the Intent handoff note):
 * written INTO a worktree by `writeGeneratedOverlayFiles`, not linked from a
 * source root. Their paths are Desktop-reserved (`custom-sr-*` in a provider's
 * agents directory), so the path itself authenticates them: they stay
 * commit-excluded across every later overlay pass, whatever their content.
 */
const GENERATED_PATH = /^\.(?:claude|codex|gemini|kimi-code)\/agents\/custom-sr-[a-z0-9-]+\.(?:md|toml)$/
export const GENERATED_HANDOFF_PATH = '.specrails/intent-handoff.md'
/** The session's numbered decisions (written by Desktop) and the record its scribe leaves at each sync (read by Core at the hand-off). */
export const GENERATED_DECISIONS_PATH = '.specrails/intent-decisions.md'
export const GENERATED_SPEC_SYNC_PATH = '.specrails/spec-sync.json'
/** The person's own CLAUDE.md, carried into an interactive session as a project rule. */
export const USER_INSTRUCTIONS_RULE_PATH = `.claude/rules/${USER_INSTRUCTIONS_RULE}`

export function isDesktopGeneratedPath(rel: string): boolean {
  return GENERATED_PATH.test(rel) || rel === GENERATED_HANDOFF_PATH || rel === GENERATED_DECISIONS_PATH || rel === GENERATED_SPEC_SYNC_PATH || rel === USER_INSTRUCTIONS_RULE_PATH
}

function readJsonObject(file: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** The base a managed local-settings copy is rendered from: the first source that has one, else empty. */
function managedSettingsBase(sources: readonly string[]): { base: Record<string, unknown>; invalid: string | null } {
  const source = sources.find((candidate) => fs.existsSync(candidate))
  if (!source) return { base: {}, invalid: null }
  const parsed = readJsonObject(source)
  return parsed ? { base: parsed, invalid: null } : { base: {}, invalid: source }
}

/**
 * Is `destination` exactly a managed copy: the source settings plus only our
 * hook entries and the person's carried entries (`carried`, as the manifest
 * recorded them)? Both sides lose the carried entries, so a carried hook the
 * source settings also hold compares equal.
 */
function isManagedSettingsCopy(destination: string, sources: readonly string[], carried: CarriedLocalSettings | null = null): boolean {
  const stat = lstatSafe(destination)
  if (!stat?.isFile() || stat.isSymbolicLink()) return false
  const live = readJsonObject(destination)
  if (!live || !hasAnyPolicyHook(live)) return false
  const strip = (settings: Record<string, unknown>) => stripCarriedSettings(stripPolicyHook(settings), carried)
  return stableJson(strip(live)) === stableJson(strip(managedSettingsBase(sources).base))
}

/** providerDir children that must NEVER be linked into a worktree: nested
 *  pipeline worktrees must stay local to THIS worktree (linking would share
 *  them across concurrent rails — collisions). */
const SKIP_PROVIDER_ENTRIES = new Set(['worktrees'])

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** True when `p` resolves (following symlinks) to a directory. */
function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** lstat that returns null instead of throwing. */
function lstatSafe(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p)
  } catch {
    return null
  }
}

/** Read a prior pass's manifest — tolerant of absence/corruption. */
function readManifest(manifestPath: string): string[] {
  return readOverlayManifest(manifestPath)?.paths ?? []
}

function parseManifestRecord(value: unknown): OverlayManifestRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.kind === 'symlink' && typeof record.target === 'string' && path.isAbsolute(record.target)) {
    return { kind: 'symlink', target: record.target }
  }
  if (record.kind === 'file' && typeof record.sha256 === 'string' && /^[0-9a-f]{64}$/.test(record.sha256) &&
      typeof record.size === 'number' && Number.isSafeInteger(record.size) && record.size >= 0) {
    const json = record.json && typeof record.json === 'object' && !Array.isArray(record.json)
      ? record.json as Record<string, unknown>
      : undefined
    return { kind: 'file', sha256: record.sha256, size: record.size, ...(json ? { json } : {}) }
  }
  if (record.kind === 'directory' && typeof record.digest === 'string' && /^[0-9a-f]{64}$/.test(record.digest)) {
    return { kind: 'directory', digest: record.digest }
  }
  return null
}

/** Parse an overlay manifest (v1 `paths` only, or v2 with `records`). Null
 *  when absent or unreadable. Malformed records are dropped, never trusted. */
export function readOverlayManifest(manifestPath: string): OverlayManifest | null {
  try {
    return parseOverlayManifest(fs.readFileSync(manifestPath, 'utf-8'))
  } catch {
    return null
  }
}

/** Parse manifest text (see {@link readOverlayManifest}). */
export function parseOverlayManifest(text: string): OverlayManifest | null {
  try {
    const raw = JSON.parse(text) as unknown
    const paths = Array.isArray(raw) ? raw : (raw as { paths?: unknown })?.paths
    if (!Array.isArray(paths)) return null
    const version = !Array.isArray(raw) && typeof (raw as { version?: unknown }).version === 'number'
      ? (raw as { version: number }).version
      : 1
    const records: Record<string, OverlayManifestRecord> = {}
    const rawRecords = Array.isArray(raw) ? null : (raw as { records?: unknown }).records
    if (version >= 2 && rawRecords && typeof rawRecords === 'object' && !Array.isArray(rawRecords)) {
      for (const [rel, value] of Object.entries(rawRecords as Record<string, unknown>)) {
        const record = parseManifestRecord(value)
        if (record && safeRelativePath(rel) === rel) records[rel] = record
      }
    }
    const carried = Array.isArray(raw) ? null : parseCarriedSettings((raw as { carried?: unknown }).carried)
    return { version, paths: paths.filter((p): p is string => typeof p === 'string'), records, ...(carried ? { carried } : {}) }
  } catch {
    return null
  }
}

/** Describe what is at `target` now, for the manifest. Null for anything else. */
export function overlayManifestRecordFor(target: string, rel: string): OverlayManifestRecord | null {
  try {
    const stat = fs.lstatSync(target)
    if (stat.isSymbolicLink()) {
      return { kind: 'symlink', target: path.resolve(path.dirname(target), fs.readlinkSync(target)) }
    }
    if (stat.isFile()) {
      const bytes = fs.readFileSync(target)
      const record: OverlayManifestRecord = { kind: 'file', sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
      if (rel === MANAGED_LOCAL_SETTINGS) {
        try {
          const parsed = JSON.parse(bytes.toString('utf8')) as unknown
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) record.json = parsed as Record<string, unknown>
        } catch { /* not JSON: only the exact hash can prove it */ }
      }
      return record
    }
    if (stat.isDirectory()) {
      const digest = dereferencedDigest(target)
      return digest ? { kind: 'directory', digest } : null
    }
    return null
  } catch {
    return null
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>).sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/**
 * Local settings with only Specrails-owned content removed: every agent policy
 * hook entry, and `deniedMcpServers` (the connectors writer's key) unless the
 * Specrails-written baseline already carried it — then it came from the
 * project's own settings and must match exactly.
 */
function withoutSpecrailsSettings(settings: Record<string, unknown>, baseline: Record<string, unknown> | null): string {
  const next = stripPolicyHook(settings)
  if (!baseline || !Object.prototype.hasOwnProperty.call(baseline, 'deniedMcpServers')) delete next.deniedMcpServers
  return stableJson(next)
}

/**
 * True when `target` (the live path, or its moved copy) still holds exactly
 * what the overlay recorded writing at `rel`. Symlinks compare their target;
 * files their bytes; the managed local settings may differ only in
 * Specrails-owned entries; copied directories their dereferenced digest.
 * Anything unreadable or of another kind is unproven (false).
 */
export function matchesOverlayManifestRecord(target: string, rel: string, record: OverlayManifestRecord): boolean {
  const live = overlayManifestRecordFor(target, rel)
  if (!live || live.kind !== record.kind) return false
  if (live.kind === 'symlink' && record.kind === 'symlink') return live.target === record.target
  if (live.kind === 'directory' && record.kind === 'directory') return live.digest === record.digest
  if (live.kind !== 'file' || record.kind !== 'file') return false
  if (live.sha256 === record.sha256 && live.size === record.size) return true
  if (rel !== MANAGED_LOCAL_SETTINGS || !live.json || !record.json) return false
  return withoutSpecrailsSettings(live.json, record.json) === withoutSpecrailsSettings(record.json, record.json)
}

/** v1 manifests have no records: the managed local settings are provably
 *  Specrails's own only when nothing but Specrails-owned entries remain. */
export function isSpecrailsOnlyLocalSettings(target: string): boolean {
  const stat = lstatSafe(target)
  if (!stat?.isFile() || stat.isSymbolicLink()) return false
  const parsed = readJsonObject(target)
  return !!parsed && withoutSpecrailsSettings(parsed, null) === '{}'
}

function safeRelativePath(value: string): string | null {
  // `value` is already constructed with POSIX separators. Preserve whitespace
  // and, on POSIX, a literal backslash: both are valid filename characters.
  // On Windows a backslash is a separator and is rejected fail-closed.
  if (process.platform === 'win32' && value.includes('\\')) return null
  if (value.split('/').includes('..')) return null
  const normalized = path.posix.normalize(value)
  if (
    !normalized || normalized === '.' || normalized.startsWith('../') ||
    path.posix.isAbsolute(normalized) || normalized.includes('\0')
  ) return null
  return normalized
}

/** The configured source roots in priority order, deduped, never the worktree
 *  itself (self-overlay paranoia extends to fallback roots). */
function overlayRootsOf(input: WorktreeOverlayInput): string[] {
  const worktree = path.resolve(input.worktreePath)
  const roots: string[] = []
  const seen = new Set<string>()
  for (const root of [input.sourceRoot, ...(input.fallbackSourceRoots ?? [])]) {
    if (!root) continue
    const resolved = path.resolve(root)
    if (resolved === worktree || seen.has(resolved)) continue
    seen.add(resolved)
    roots.push(root)
  }
  return roots
}

/** Candidate source paths (one per configured root, priority order) an overlay
 *  manifest entry may authenticate against. Empty for unauthorised rels. */
function sourceCandidatesForOverlayEntry(input: WorktreeOverlayInput, rel: string): string[] {
  const roots = overlayRootsOf(input)
  if (rel === '.mcp.json' || (OPENSPEC_CONFIG_FILES as readonly string[]).includes(rel) || [input.instructionsFilename, 'CLAUDE.md', 'AGENTS.md', 'GEMINI.md'].includes(rel)) {
    return roots.map((root) => path.join(root, rel))
  }
  const providerPrefix = [input.providerDir, '.claude', '.codex', '.gemini', '.kimi-code'].map(dir => `${dir}/`).find(prefix => rel.startsWith(prefix))
  if (!providerPrefix) return []
  const providerRel = rel.slice(providerPrefix.length)
  if (!providerRel || providerRel === 'worktrees' || providerRel.startsWith('worktrees/')) return []
  const candidates = roots.map((root) => path.join(root, ...rel.split('/')))
  const user = userScopeSource(input, rel)
  return user ? [...candidates, user] : candidates
}

/** The person's own entry a provider-dir path may link to (`<root>/<child>/<name>…`), or null. */
function userScopeSource(input: Pick<WorktreeOverlayInput, 'providerDir' | 'userScope'>, rel: string): string | null {
  const scope = input.userScope
  if (!scope || !rel.startsWith(`${input.providerDir}/`)) return null
  const parts = rel.slice(input.providerDir.length + 1).split('/')
  if (parts.length < 2 || !scope.children.includes(parts[0]!) || parts.some((part) => !part || part === '.' || part === '..')) return null
  return path.join(scope.root, ...parts)
}

/** True when the worktree entry at `rel` is a link into the person's user scope (a carried entry). */
function isUserScopeLink(input: Pick<WorktreeOverlayInput, 'worktreePath' | 'providerDir' | 'userScope'>, rel: string): boolean {
  const source = userScopeSource(input, rel)
  if (!source) return false
  const destination = path.join(input.worktreePath, ...rel.split('/'))
  try {
    if (!fs.lstatSync(destination).isSymbolicLink()) return false
    return path.resolve(path.dirname(destination), fs.readlinkSync(destination)) === path.resolve(source)
  } catch {
    return false
  }
}

function sha256(parts: readonly (string | Buffer)[]): string {
  const hash = createHash('sha256')
  for (const part of parts) hash.update(part)
  return hash.digest('hex')
}

/** Content fingerprint that follows nested links. This deliberately matches
 * the copy fallback's dereferencing semantics. */
function dereferencedDigest(target: string, ancestors = new Set<string>()): string | null {
  try {
    const stat = fs.statSync(target)
    if (stat.isFile()) return sha256(['file\0', fs.readFileSync(target)])
    if (!stat.isDirectory()) return null
    const real = fs.realpathSync(target)
    if (ancestors.has(real)) return null
    const nextAncestors = new Set(ancestors).add(real)
    const parts: Array<string | Buffer> = ['directory\0']
    for (const name of fs.readdirSync(target).sort()) {
      const childDigest = dereferencedDigest(path.join(target, name), nextAncestors)
      if (!childDigest) return null
      parts.push(name, '\0', childDigest, '\0')
    }
    return sha256(parts)
  } catch {
    return null
  }
}

export function fingerprintOverlayCleanupPath(
  target: string,
): Omit<OverlayCleanupEvidence, 'path'> | null {
  try {
    const stat = fs.lstatSync(target)
    if (stat.isSymbolicLink()) {
      const resolved = path.resolve(path.dirname(target), fs.readlinkSync(target))
      return { kind: 'symlink', digest: sha256(['symlink\0', resolved]) }
    }
    if (stat.isFile()) return { kind: 'file', digest: sha256(['file\0', fs.readFileSync(target)]) }
    if (stat.isDirectory()) {
      const digest = dereferencedDigest(target)
      return digest ? { kind: 'directory', digest } : null
    }
    return null
  } catch {
    return null
  }
}

/** Authenticate candidate manifest entries against the configured overlay
 * source and capture immutable cleanup evidence. The writable manifest alone
 * never grants ownership of an arbitrary worktree path. */
export function captureOverlayCleanupEvidence(
  input: WorktreeOverlayInput,
  candidates: readonly string[],
  includeManifest = false,
): OverlayCleanupEvidence[] {
  const evidence: OverlayCleanupEvidence[] = []
  const seen = new Set<string>()
  // What the last user-scope pass merged into the managed local settings.
  const carried = input.userScope ? readOverlayManifest(path.join(input.worktreePath, OVERLAY_MANIFEST))?.carried ?? null : null
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const rel = safeRelativePath(candidate)
    if (!rel || seen.has(rel)) continue
    const destination = path.join(input.worktreePath, ...rel.split('/'))
    if (rel === OVERLAY_MANIFEST) {
      if (!includeManifest) continue
      const fingerprint = fingerprintOverlayCleanupPath(destination)
      if (fingerprint) {
        evidence.push({ path: rel, ...fingerprint })
        seen.add(rel)
      }
      continue
    }
    if (isDesktopGeneratedPath(rel)) {
      // A regular file only: never a link a checkout or an agent put there.
      const stat = lstatSafe(destination)
      const fingerprint = stat?.isFile() && !stat.isSymbolicLink() ? fingerprintOverlayCleanupPath(destination) : null
      if (fingerprint) {
        evidence.push({ path: rel, ...fingerprint })
        seen.add(rel)
      }
      continue
    }
    const sources = sourceCandidatesForOverlayEntry(input, rel)
    if (rel === MANAGED_LOCAL_SETTINGS && input.providerDir === '.claude' && isManagedSettingsCopy(destination, sources, carried)) {
      const fingerprint = fingerprintOverlayCleanupPath(destination)
      if (fingerprint) {
        evidence.push({ path: rel, ...fingerprint })
        seen.add(rel)
      }
      continue
    }
    if (sources.length === 0) continue
    const destinationStat = lstatSafe(destination)
    if (!destinationStat) continue
    if (destinationStat.isSymbolicLink()) {
      let target: string
      try {
        target = path.resolve(path.dirname(destination), fs.readlinkSync(destination))
      } catch {
        continue
      }
      if (!sources.some((source) => path.resolve(source) === target)) continue
    } else {
      const destinationDigest = dereferencedDigest(destination)
      if (!destinationDigest) continue
      if (!sources.some((source) => {
        if (dereferencedDigest(source) === destinationDigest) return true
        // A bootstrap refresh is still an exact, reproducible source copy.
        if (![input.instructionsFilename, 'CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.kimi-code/AGENTS.md'].includes(rel) || !destinationStat.isFile()) return false
        try { return fs.readFileSync(destination, 'utf8') === refreshLegacyInstructions(fs.readFileSync(source, 'utf8')) } catch { return false }
      })) continue
    }
    const fingerprint = fingerprintOverlayCleanupPath(destination)
    if (!fingerprint) continue
    evidence.push({ path: rel, ...fingerprint })
    seen.add(rel)
  }
  return evidence
}

/** Revalidate one persisted overlay proof against the live worktree. */
export function matchesOverlayCleanupEvidence(
  worktreePath: string,
  evidence: OverlayCleanupEvidence,
): boolean {
  const rel = safeRelativePath(evidence.path)
  if (!rel || !/^[0-9a-f]{64}$/.test(evidence.digest)) return false
  return matchesOverlayCleanupEvidenceAtPath(
    path.join(worktreePath, ...rel.split('/')),
    evidence,
  )
}

/** Revalidate persisted evidence against an explicit path. Cleanup uses this
 * for leaf-by-leaf deletion inside an authenticated copied directory. */
export function matchesOverlayCleanupEvidenceAtPath(
  target: string,
  evidence: Pick<OverlayCleanupEvidence, 'kind' | 'digest'>,
): boolean {
  if (!/^[0-9a-f]{64}$/.test(evidence.digest)) return false
  const live = fingerprintOverlayCleanupPath(target)
  return live?.kind === evidence.kind && live.digest === evidence.digest
}

/** Narrow allocation-time authority after a run. Revalidation may revoke an
 * entry but can never replace its original fingerprint with a newly modified
 * value (especially important for the source-less writable manifest). */
export function revalidateOverlayCleanupEvidence(
  input: WorktreeOverlayInput,
  original: readonly OverlayCleanupEvidence[],
): OverlayCleanupEvidence[] {
  const originalByPath = new Map(original.map((entry) => [entry.path, entry]))
  return captureOverlayCleanupEvidence(input, original.map((entry) => entry.path), true)
    .filter((live) => {
      const prior = originalByPath.get(live.path)
      return prior?.kind === live.kind && prior.digest === live.digest
    })
}

/**
 * Create `dest` as a link to `src` (symlink on POSIX; junction-then-symlink on
 * Windows for dirs), degrading to a dereferencing COPY when links fail.
 * Records `rel` on success; pushes a warning on total failure.
 */
function linkOrCopyEntry(src: string, dest: string, rel: string, created: string[], warnings: string[]): void {
  const srcIsDir = isDir(src)
  let linked = false
  if (process.platform === 'win32' && srcIsDir) {
    try {
      fs.symlinkSync(src, dest, 'junction')
      linked = true
    } catch {
      /* fall through */
    }
  }
  if (!linked) {
    try {
      fs.symlinkSync(src, dest)
      linked = true
    } catch {
      /* fall through to copy */
    }
  }
  if (!linked) {
    // Copy fallback (Windows without symlink rights, exotic filesystems).
    // Dereference so workspace-internal symlinks become real files.
    try {
      // A filter avoids Node 22's native Unicode directory-copy failure on
      // Windows (nodejs/node#61878). The caller admits only a missing destination.
      // Copy-on-write clone where possible (APFS via `cp -c`; util/clone-copy.ts).
      cloneCopySync(src, dest, { dereference: true })
      linked = true
    } catch (err) {
      warnings.push(`failed to link ${rel}: ${errMsg(err)}`)
      return
    }
  }
  created.push(rel)
}

/** True when `secondary` contributes any entry name (recursively, by tree
 *  shape) that is not reachable through `primary`. Drives the resume-time
 *  upgrade of a prior whole-dir link into a merged real dir. Follows dir
 *  symlinks with a realpath ancestor guard (framework subtrees are links). */
function contributesExtraEntries(secondary: string, primary: string, ancestors = new Set<string>()): boolean {
  let names: string[]
  try {
    names = fs.readdirSync(secondary)
  } catch {
    return false
  }
  let real: string
  try {
    real = fs.realpathSync(secondary)
  } catch {
    return false
  }
  if (ancestors.has(real)) return false
  const nextAncestors = new Set(ancestors).add(real)
  for (const name of names) {
    const primaryChild = path.join(primary, name)
    if (!lstatSafe(primaryChild)) return true
    const secondaryChild = path.join(secondary, name)
    if (isDir(secondaryChild) && isDir(primaryChild) &&
        contributesExtraEntries(secondaryChild, primaryChild, nextAncestors)) {
      return true
    }
  }
  return false
}

/**
 * Merge the ordered existing sources for ONE entry into `dest`
 * non-destructively (`srcs` = the roots' paths that exist for this rel,
 * priority order — earlier roots win):
 *  - dest missing, one contributing dir (or a file first) → link whole entry.
 *  - dest missing, several contributing dirs → REAL dir + per-child recursion
 *    (a whole-dir link to either root would hide the other's children).
 *  - dest is OUR prior link/copy → re-claim; rebuild from the current ordered
 *    sources when a higher-priority winner appears or another root contributes
 *    extra directory entries (resume path).
 *  - dest is a real dir AND the highest-priority src is a dir → recurse per
 *    child over the union (per-file links where checkout is partially present).
 *  - anything else → skip (the checkout's content always wins).
 */
function mergeLink(
  srcs: string[],
  dest: string,
  rel: string,
  created: string[],
  warnings: string[],
  priorOwned: ReadonlySet<string>,
  converted: Set<string>,
): void {
  if (srcs.length === 0) return
  const primary = srcs[0]
  const primaryIsDir = isDir(primary)
  // A highest-priority FILE shadows every lower-priority entry, including
  // directories. Only collect mergeable dirs when the primary itself is one.
  const dirSrcs = primaryIsDir ? srcs.filter((src) => isDir(src)) : []
  const destSt = lstatSafe(dest)

  if (!destSt) {
    if (!primaryIsDir || dirSrcs.length <= 1) {
      // A file in the highest-priority root shadows lower roots entirely; a
      // dir contributed by a single root keeps the whole-dir link (status quo).
      linkOrCopyEntry(primary, dest, rel, created, warnings)
      return
    }
    try {
      fs.mkdirSync(dest, { recursive: true })
    } catch (err) {
      warnings.push(`failed to create ${rel}: ${errMsg(err)}`)
      return
    }
    // The merged real dir itself is NOT recorded (precedent: the providerDir
    // root); only its leaf links carry manifest entries + cleanup evidence.
    mergeChildren(dirSrcs, dest, rel, created, warnings, priorOwned, converted)
    return
  }

  if (destSt.isSymbolicLink()) {
    // Idempotent re-claim of a link a prior pass created; a foreign symlink
    // (brought by the checkout) is left alone and NOT claimed.
    let target: string
    try {
      target = path.resolve(path.dirname(dest), fs.readlinkSync(dest))
    } catch {
      return /* unreadable link — leave it */
    }
    const owned = srcs.find((src) => path.resolve(src) === target)
    // Target equality authenticates WHAT the link points at, but not WHO made
    // it. Destructive resume conversion additionally requires authenticated
    // prior-manifest ownership; a checkout/foreign link may legitimately point
    // at the same configured source and must never be replaced or claimed.
    if (!owned || !priorOwned.has(rel)) return
    const winnerChanged = path.resolve(owned) !== path.resolve(primary)
    const needsDirectoryMerge =
      isDir(owned) && primaryIsDir && dirSrcs.length > 1 &&
      dirSrcs.some((src) => src !== owned && contributesExtraEntries(src, owned))
    if (winnerChanged || needsDirectoryMerge) {
      // Resume upgrade: rebuild OUR authenticated entry when a higher-priority
      // source appeared or another dir now contributes children. Re-entering
      // mergeLink with a missing destination selects the current winner and
      // materializes a merged REAL dir when required.
      try {
        fs.unlinkSync(dest)
      } catch (err) {
        warnings.push(`failed to upgrade ${rel}: ${errMsg(err)}`)
        created.push(rel) // still ours — keep it commit-excluded
        return
      }
      converted.add(rel)
      mergeLink(srcs, dest, rel, created, warnings, priorOwned, converted)
      return
    }
    created.push(rel)
    return
  }

  if ((destSt.isDirectory() || destSt.isFile()) && priorOwned.has(rel)) {
    // Windows may have materialized a prior overlay as a COPY when link
    // creation was unavailable. Rebuild an authenticated source-identical copy
    // when a higher-priority source appeared or a directory needs children
    // from another root. Merely recursing into a prior dir copy would leave its
    // old children unrecorded after the parent digest stops matching.
    const destinationDigest = dereferencedDigest(dest)
    const owned = destinationDigest
      ? srcs.find((src) => dereferencedDigest(src) === destinationDigest)
      : undefined
    const winnerChanged = !!owned && path.resolve(owned) !== path.resolve(primary)
    const needsDirectoryMerge =
      !!owned && isDir(owned) && primaryIsDir && dirSrcs.length > 1 &&
      dirSrcs.some((src) => src !== owned && contributesExtraEntries(src, owned))
    if (owned && (winnerChanged || needsDirectoryMerge)) {
      try {
        // Recompute immediately before removal so a user modification between
        // manifest authentication and conversion revokes destructive authority.
        if (dereferencedDigest(dest) !== destinationDigest) return
        fs.rmSync(dest, { recursive: destSt.isDirectory() })
      } catch (err) {
        warnings.push(`failed to upgrade ${rel}: ${errMsg(err)}`)
        return
      }
      converted.add(rel)
      mergeLink(srcs, dest, rel, created, warnings, priorOwned, converted)
      return
    }
  }

  if (destSt.isDirectory() && primaryIsDir && dirSrcs.length > 0) {
    mergeChildren(dirSrcs, dest, rel, created, warnings, priorOwned, converted)
    return
  }
  // dest exists as a file (or src is a file while dest is a dir) — never overwrite.
}

/** Recurse `mergeLink` per child over the UNION of children across the
 *  contributing dirs, preserving root priority order. */
function mergeChildren(
  dirSrcs: string[],
  dest: string,
  rel: string,
  created: string[],
  warnings: string[],
  priorOwned: ReadonlySet<string>,
  converted: Set<string>,
): void {
  const names = new Set<string>()
  for (const dir of dirSrcs) {
    try {
      for (const name of fs.readdirSync(dir)) names.add(name)
    } catch (err) {
      warnings.push(`failed to read ${rel}: ${errMsg(err)}`)
    }
  }
  for (const name of [...names].sort()) {
    const childSrcs = dirSrcs.map((dir) => path.join(dir, name)).filter((p) => lstatSafe(p) !== null)
    mergeLink(
      childSrcs,
      path.join(dest, name),
      `${rel}/${name}`,
      created,
      warnings,
      priorOwned,
      converted,
    )
  }
}

function refreshLegacyInstructions(text: string): string {
  return text.replace(/<!-- specrails-managed:start -->[\s\S]*?<!-- specrails-managed:end -->/g, block => {
    if (!block.includes('skills/sr-*')) return block
    return '<!-- specrails-managed:start -->\n\n# Specrails agent runtime\n\nFollow the frozen repository scope and official OpenSpec workflow supplied for your role. The host coordinates architect, developer, verification and reviewer; do not launch nested implement orchestration. Read project README, manifests, contracts and relevant nested instructions. Report incomplete tasks and permission blockers with their repository and path.\n\n<!-- specrails-managed:end -->'
  })
}

/** Copy `src` → `dest` only when `dest` does not exist. Records `rel`. */
function copyIfAbsent(src: string, dest: string, rel: string, created: string[], warnings: string[]): void {
  if (!fs.existsSync(src)) return
  if (lstatSafe(dest)) return // checkout (or a prior pass, re-claimed via manifest) wins
  try {
    // Adapter instruction paths may be nested (Kimi uses
    // `.kimi-code/AGENTS.md`), unlike the historical root-level CLAUDE.md.
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    cloneCopySync(src, dest)
    created.push(rel)
  } catch (err) {
    warnings.push(`failed to copy ${rel}: ${errMsg(err)}`)
  }
}

function applyManagedLocalSettings(
  input: WorktreeOverlayInput,
  worktreePath: string,
  roots: readonly string[],
  priorOwned: ReadonlySet<string>,
  created: string[],
  warnings: string[],
): void {
  const rel = MANAGED_LOCAL_SETTINGS
  const dest = path.join(worktreePath, ...rel.split('/'))
  const stat = lstatSafe(dest)
  if (stat && !priorOwned.has(rel)) {
    warnings.push(`${rel} belongs to the checkout; the agent policy hook is not installed in this worktree`)
    return
  }
  try {
    const { base, invalid } = managedSettingsBase(roots.map((root) => path.join(root, ...rel.split('/'))))
    if (invalid) warnings.push(`${invalid} is not valid JSON; the worktree's local settings carry only the policy hook`)
    const next = input.policyHookCommand ? mergePolicyHook(base, input.policyHookCommand) : stripPolicyHook(base)
    if (stat && (stat.isSymbolicLink() || !stat.isFile())) fs.rmSync(dest, { recursive: true, force: true })
    if (Object.keys(next).length === 0) {
      if (stat?.isFile() && !stat.isSymbolicLink()) fs.unlinkSync(dest)
      return
    }
    const body = `${JSON.stringify(next, null, 2)}\n`
    let current: string | null = null
    try { current = fs.readFileSync(dest, 'utf8') } catch { /* absent */ }
    if (current !== body) {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, body, { mode: 0o600 })
    }
    created.push(rel)
  } catch (err) {
    warnings.push(`failed to write ${rel}: ${errMsg(err)}`)
  }
}

/**
 * Remove what `applyUserScopeOverlay` carried: authenticated links into the
 * person's user scope and the instructions rule (left when an agent changed
 * it; it stays commit-excluded). Returns the removed paths.
 */
function removeCarriedUserScope(input: WorktreeOverlayInput, prior: readonly string[], warnings: string[]): Set<string> {
  const removed = new Set<string>()
  let manifest: OverlayManifest | null | undefined
  for (const rel of prior) {
    const target = path.join(input.worktreePath, ...rel.split('/'))
    if (isUserScopeLink(input, rel)) {
      try {
        fs.unlinkSync(target)
        removed.add(rel)
      } catch (err) {
        warnings.push(`failed to remove ${rel}: ${errMsg(err)}`)
      }
      continue
    }
    if (rel !== USER_INSTRUCTIONS_RULE_PATH || input.providerDir !== '.claude') continue
    if (manifest === undefined) manifest = readOverlayManifest(path.join(input.worktreePath, OVERLAY_MANIFEST))
    const record = manifest?.records[rel]
    if (!record || !matchesOverlayManifestRecord(target, rel, record)) continue
    try {
      fs.unlinkSync(target)
      removed.add(rel)
    } catch (err) {
      warnings.push(`failed to remove ${rel}: ${errMsg(err)}`)
    }
  }
  return removed
}

/**
 * Apply the overlay. Never throws; see the module header for semantics.
 */
export function applyWorktreeOverlay(input: WorktreeOverlayInput): WorktreeOverlayResult {
  const { worktreePath, sourceRoot, providerDir, instructionsFilename } = input
  const warnings: string[] = []
  const created: string[] = []
  const manifestPath = path.join(worktreePath, OVERLAY_MANIFEST)
  let prior = captureOverlayCleanupEvidence(input, readManifest(manifestPath)).map((entry) => entry.path)
  // A full pass is Specrails' baseline: what an interactive session carried
  // from the person's user scope (links, the instructions rule) goes here,
  // and the managed local settings below are rendered without it.
  if (input.userScope) {
    const removed = removeCarriedUserScope(input, prior, warnings)
    if (removed.size > 0) prior = prior.filter((rel) => !removed.has(rel))
  }
  const priorOwned = new Set(prior)
  const converted = new Set<string>()

  try {
    if (!isDir(worktreePath)) {
      warnings.push(`worktree dir missing: ${worktreePath}`)
      return { createdPaths: [], cleanupEvidence: [], warnings }
    }
    if (path.resolve(sourceRoot) === path.resolve(worktreePath)) {
      // Paranoia: never overlay a worktree onto itself.
      return { createdPaths: [], cleanupEvidence: [], warnings }
    }
    const roots = overlayRootsOf(input)
    const managesLocalSettings = providerDir === '.claude' && input.policyHookCommand !== undefined

    // 1. providerDir merge-overlay (commands/agents/skills/rules/settings/…),
    //    over the UNION of entries across the configured roots (earlier wins).
    const srcProviders = roots.map((root) => path.join(root, providerDir)).filter((p) => isDir(p))
    const nestedInstructionsEntry =
      path.normalize(path.dirname(instructionsFilename)) === path.normalize(providerDir)
        ? path.basename(instructionsFilename)
        : null
    if (srcProviders.length > 0) {
      const destProvider = path.join(worktreePath, providerDir)
      // The providerDir root is ALWAYS a real local dir (never a link) so
      // nested `.claude/worktrees/**` stay local — see the module header.
      let providerReady = true
      const destSt = lstatSafe(destProvider)
      if (!destSt) {
        try {
          fs.mkdirSync(destProvider, { recursive: true })
        } catch (err) {
          warnings.push(`failed to create ${providerDir}: ${errMsg(err)}`)
          providerReady = false
        }
      } else if (!destSt.isDirectory()) {
        warnings.push(`${providerDir} exists in the checkout but is not a directory — skipping the framework overlay`)
        providerReady = false
      }
      if (providerReady) {
        const names = new Set<string>()
        for (const srcProvider of srcProviders) {
          try {
            for (const name of fs.readdirSync(srcProvider)) names.add(name)
          } catch (err) {
            warnings.push(`failed to read source ${providerDir}: ${errMsg(err)}`)
          }
        }
        for (const name of [...names].sort()) {
          // A nested provider instruction (Kimi's `.kimi-code/AGENTS.md`) must
          // follow the spawn-local COPY semantics in step 3, not become a link
          // merely because it also lives directly under providerDir.
          if (SKIP_PROVIDER_ENTRIES.has(name) || name === nestedInstructionsEntry) continue
          if (managesLocalSettings && name === 'settings.local.json') continue
          const childSrcs = srcProviders.map((srcProvider) => path.join(srcProvider, name)).filter((p) => lstatSafe(p) !== null)
          mergeLink(
            childSrcs,
            path.join(destProvider, name),
            `${providerDir}/${name}`,
            created,
            warnings,
            priorOwned,
            converted,
          )
        }
      }
    }

    // 1b. `.claude/settings.local.json` — a managed COPY: the sources' local
    //     settings with the agent policy hook merged in. A checkout that brings
    //     its own file keeps it (tracked content always wins) and the run goes
    //     without the hook, said in a warning.
    if (managesLocalSettings) {
      applyManagedLocalSettings(input, worktreePath, roots, priorOwned, created, warnings)
    }

    // 2. `.mcp.json` — COPY (spawn-local), only when the checkout lacks one.
    //    First root that has one wins.
    const mcpSrc = roots.map((root) => path.join(root, '.mcp.json')).find((p) => fs.existsSync(p))
    if (mcpSrc) copyIfAbsent(mcpSrc, path.join(worktreePath, '.mcp.json'), '.mcp.json', created, warnings)

    // An untracked OpenSpec config is absent from `git worktree add`. Without
    // a local root, nested repositories may discover another project's root.
    // Copy only configuration, preserving either checkout-owned spelling and
    // keeping specs/changes isolated. Never write through an openspec symlink.
    if (!OPENSPEC_CONFIG_FILES.some(rel => lstatSafe(path.join(worktreePath, rel)))) {
      const openspecDir = lstatSafe(path.join(worktreePath, 'openspec'))
      if (!openspecDir || (openspecDir.isDirectory() && !openspecDir.isSymbolicLink())) {
        const config = roots.flatMap(root => OPENSPEC_CONFIG_FILES.map(rel => ({ rel, source: path.join(root, rel) })))
          .find(entry => fs.existsSync(entry.source))
        if (config) copyIfAbsent(config.source, path.join(worktreePath, config.rel), config.rel, created, warnings)
      }
    }

    // 3. Provider instruction path — COPY when a source has one and the
    //    checkout doesn't (a repo-tracked provider instruction always wins).
    const instructionsSrc = roots.map((root) => path.join(root, instructionsFilename)).find((p) => fs.existsSync(p))
    if (instructionsSrc) {
      copyIfAbsent(
        instructionsSrc,
        path.join(worktreePath, instructionsFilename),
        instructionsFilename,
        created,
        warnings,
      )
    }
    // Refresh only overlay-owned legacy bootstrap blocks. Project-authored
    // instructions and text outside the managed block remain untouched.
    if (created.includes(instructionsFilename) || priorOwned.has(instructionsFilename)) {
      const dest = path.join(worktreePath, instructionsFilename)
      const stat = lstatSafe(dest)
      if (stat?.isFile() && !stat.isSymbolicLink()) {
        const text = fs.readFileSync(dest, 'utf8')
        const next = refreshLegacyInstructions(text)
        if (next !== text) fs.writeFileSync(dest, next)
      }
    }
  } catch (err) {
    warnings.push(`overlay failed: ${errMsg(err)}`)
  }

  // Union with the prior manifest so a RESUMED worktree keeps every overlay
  // entry excluded from commits, then persist (the manifest is overlay-owned).
  // A converted whole-dir link is no longer an overlay leaf. Drop it even if
  // the merged real directory happens to have the same dereferenced digest as
  // one source root (e.g. a fallback root already contains the full superset).
  const all = [...new Set([...prior.filter((rel) => !converted.has(rel)), ...created])]
  if (all.length > 0) {
    try {
      // Record what the overlay wrote, only for paths authenticated against
      // the sources right now (a just-written link/copy, or a prior pass's
      // still source-identical entry). Anything unauthenticated gets no
      // record, so release can never take it for regenerable kit.
      const records: Record<string, OverlayManifestRecord> = {}
      for (const entry of captureOverlayCleanupEvidence(input, all)) {
        const record = overlayManifestRecordFor(path.join(worktreePath, ...entry.path.split('/')), entry.path)
        if (record) records[entry.path] = record
      }
      const manifest: OverlayManifest = { version: OVERLAY_MANIFEST_VERSION, paths: all, records }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
      if (!all.includes(OVERLAY_MANIFEST)) all.push(OVERLAY_MANIFEST)
    } catch (err) {
      warnings.push(`failed to write overlay manifest: ${errMsg(err)}`)
    }
  }
  const cleanupEvidence = captureOverlayCleanupEvidence(input, all, true)
  return { createdPaths: cleanupEvidence.map((entry) => entry.path), cleanupEvidence, warnings }
}

export interface GeneratedOverlayFile {
  /** Worktree-relative POSIX path; must be a Desktop-generated path. */
  rel: string
  content: string
  /** `create`: write only when absent (the agent keeps it current, e.g. the handoff note). Default `replace`. */
  mode?: 'replace' | 'create'
}

export interface GeneratedOverlayResult {
  written: string[]
  removed: string[]
  warnings: string[]
}

/**
 * Turn an overlay-owned whole-directory link on the way to a generated file
 * into a real directory of per-child links, so the file lands in the worktree
 * and never in the linked source (a workspace or, for an in-repo project, the
 * person's checkout). A link the overlay does not own is never touched.
 */
function ensureLocalDirectory(worktreePath: string, relDir: string, manifest: OverlayManifest, warnings: string[]): boolean {
  const parts = relDir.split('/').filter(Boolean)
  for (let index = 1; index <= parts.length; index++) {
    const rel = parts.slice(0, index).join('/')
    const abs = path.join(worktreePath, ...parts.slice(0, index))
    const stat = lstatSafe(abs)
    if (!stat) {
      try { fs.mkdirSync(abs) } catch (err) { warnings.push(`failed to create ${rel}: ${errMsg(err)}`); return false }
      continue
    }
    if (stat.isSymbolicLink()) {
      const record = manifest.records[rel]
      if (!manifest.paths.includes(rel) || record?.kind !== 'symlink') {
        warnings.push(`${rel} is a link the overlay does not own; generated files are not written through it`)
        return false
      }
      let names: string[]
      try { names = fs.readdirSync(record.target) } catch (err) { warnings.push(`failed to read ${rel}: ${errMsg(err)}`); return false }
      try {
        fs.unlinkSync(abs)
        fs.mkdirSync(abs)
      } catch (err) {
        warnings.push(`failed to localize ${rel}: ${errMsg(err)}`)
        return false
      }
      manifest.paths = manifest.paths.filter((entry) => entry !== rel)
      delete manifest.records[rel]
      for (const name of names) {
        const childRel = `${rel}/${name}`
        const childTarget = path.join(record.target, name)
        try {
          fs.symlinkSync(childTarget, path.join(abs, name))
          manifest.paths.push(childRel)
          manifest.records[childRel] = { kind: 'symlink', target: childTarget }
        } catch (err) {
          warnings.push(`failed to link ${childRel}: ${errMsg(err)}`)
        }
      }
      continue
    }
    if (!stat.isDirectory()) {
      warnings.push(`${rel} is not a directory; generated files are not written there`)
      return false
    }
    if (manifest.records[rel]?.kind === 'directory') {
      // A copied source directory (link fallback): a file added inside would
      // break its source digest and the overlay's ownership of the copy.
      warnings.push(`${rel} is a copied overlay directory; generated files are not written there`)
      return false
    }
  }
  return true
}

/**
 * Write Desktop-generated files into a worktree as overlay-owned entries
 * (recorded in the overlay manifest: excluded from every commit and from the
 * Intent diff) and remove the ones no longer wanted. A path the checkout owns
 * is never overwritten; a removed file the agent changed is left (still
 * excluded). Idempotent; never throws.
 */
export function writeGeneratedOverlayFiles(worktreePath: string, files: readonly GeneratedOverlayFile[], remove: readonly string[] = []): GeneratedOverlayResult {
  const result: GeneratedOverlayResult = { written: [], removed: [], warnings: [] }
  if (!isDir(worktreePath)) {
    result.warnings.push(`worktree dir missing: ${worktreePath}`)
    return result
  }
  const manifestPath = path.join(worktreePath, OVERLAY_MANIFEST)
  const manifest: OverlayManifest = readOverlayManifest(manifestPath) ?? { version: OVERLAY_MANIFEST_VERSION, paths: [], records: {} }
  if (applyGeneratedFiles(worktreePath, manifest, files, remove, result)) writeManifest(manifestPath, manifest, result.warnings)
  return result
}

/** Persist a manifest edited in place (paths deduped, the carried settings kept). */
function writeManifest(manifestPath: string, manifest: OverlayManifest, warnings: string[]): void {
  try {
    const next: OverlayManifest = {
      version: OVERLAY_MANIFEST_VERSION,
      paths: [...new Set(manifest.paths)],
      records: manifest.records,
      ...(manifest.carried ? { carried: manifest.carried } : {}),
    }
    fs.writeFileSync(manifestPath, JSON.stringify(next, null, 2))
  } catch (err) {
    warnings.push(`failed to write overlay manifest: ${errMsg(err)}`)
  }
}

/** Write/remove Desktop-generated files against `manifest` (edited in place). Returns whether it changed. */
function applyGeneratedFiles(worktreePath: string, manifest: OverlayManifest, files: readonly GeneratedOverlayFile[], remove: readonly string[], result: GeneratedOverlayResult): boolean {
  let changed = false
  for (const file of files) {
    const rel = safeRelativePath(file.rel)
    if (!rel || !isDesktopGeneratedPath(rel)) { result.warnings.push(`not a Desktop-generated path: ${file.rel}`); continue }
    const dest = path.join(worktreePath, ...rel.split('/'))
    const owned = manifest.paths.includes(rel)
    const stat = lstatSafe(dest)
    if (stat && !owned) { result.warnings.push(`${rel} belongs to the checkout; left as is`); continue }
    if (stat && (stat.isSymbolicLink() || !stat.isFile())) { result.warnings.push(`${rel} is not a regular file; left as is`); continue }
    if (stat && file.mode === 'create') continue
    try {
      if (stat && fs.readFileSync(dest, 'utf8') === file.content) continue
      if (!ensureLocalDirectory(worktreePath, path.posix.dirname(rel), manifest, result.warnings)) { changed = true; continue }
      fs.writeFileSync(dest, file.content)
      if (!owned) manifest.paths.push(rel)
      const record = overlayManifestRecordFor(dest, rel)
      if (record) manifest.records[rel] = record
      result.written.push(rel)
      changed = true
    } catch (err) {
      result.warnings.push(`failed to write ${rel}: ${errMsg(err)}`)
    }
  }
  for (const candidate of remove) {
    const rel = safeRelativePath(candidate)
    if (!rel || !isDesktopGeneratedPath(rel) || !manifest.paths.includes(rel)) continue
    const dest = path.join(worktreePath, ...rel.split('/'))
    const record = manifest.records[rel]
    const stat = lstatSafe(dest)
    if (stat && !(record && matchesOverlayManifestRecord(dest, rel, record))) continue
    try {
      if (stat) fs.unlinkSync(dest)
      manifest.paths = manifest.paths.filter((entry) => entry !== rel)
      delete manifest.records[rel]
      result.removed.push(rel)
      changed = true
    } catch (err) {
      result.warnings.push(`failed to remove ${rel}: ${errMsg(err)}`)
    }
  }
  return changed
}

export interface UserScopeOverlayInput {
  /** Provider dir the entries are linked under (`.claude`). */
  providerDir: string
  /** The person's own provider config dir and the children linked from it. */
  scope: OverlayUserScope
  /** False removes everything an earlier pass carried (the person turned carrying off). */
  carry: boolean
  /** Entries merged into the managed local settings (hooks, enabled plugins); null: none. */
  settings: CarriedLocalSettings | null
  /** Body of the instructions rule; null: none. */
  instructions: string | null
}

export interface UserScopeOverlayResult {
  linked: string[]
  removed: string[]
  /** `not-managed`: the checkout brings its own local settings, so hooks and plugins are not carried. */
  settings: 'carried' | 'none' | 'not-managed'
  warnings: string[]
}

/**
 * Carry the person's own provider configuration into an interactive
 * session's worktree (Intent): per-entry links to their skills, sub-agents and
 * commands at the lowest priority (an entry the checkout or the project
 * overlay already has wins), their hooks and enabled plugins merged into the
 * overlay-managed local settings beside the policy hook, and their
 * instructions as a project rule. Everything is recorded in the overlay
 * manifest (excluded from commits and the Intent diff) and the next full
 * overlay pass removes it again. Idempotent; never throws.
 */
export function applyUserScopeOverlay(worktreePath: string, input: UserScopeOverlayInput): UserScopeOverlayResult {
  const result: UserScopeOverlayResult = { linked: [], removed: [], settings: 'none', warnings: [] }
  if (!isDir(worktreePath)) {
    result.warnings.push(`worktree dir missing: ${worktreePath}`)
    return result
  }
  const manifestPath = path.join(worktreePath, OVERLAY_MANIFEST)
  const manifest: OverlayManifest = readOverlayManifest(manifestPath) ?? { version: OVERLAY_MANIFEST_VERSION, paths: [], records: {} }
  const scoped = { worktreePath, providerDir: input.providerDir, userScope: input.scope }
  let changed = false

  // 1. Links, per entry, never over anything already there.
  const wanted = new Set<string>()
  if (input.carry) {
    for (const child of input.scope.children) {
      const sourceDir = path.join(input.scope.root, child)
      let names: string[]
      try {
        names = fs.readdirSync(sourceDir).filter((name) => !name.startsWith('.')).sort()
      } catch {
        continue
      }
      if (names.length === 0) continue
      const relDir = `${input.providerDir}/${child}`
      if (!ensureLocalDirectory(worktreePath, relDir, manifest, result.warnings)) { changed = true; continue }
      for (const name of names) {
        const rel = `${relDir}/${name}`
        wanted.add(rel)
        const dest = path.join(worktreePath, ...rel.split('/'))
        if (lstatSafe(dest)) continue // ours already, or the checkout's / the project's entry (it wins)
        const source = path.join(sourceDir, name)
        try {
          fs.symlinkSync(source, dest, process.platform === 'win32' && isDir(source) ? 'junction' : undefined)
        } catch (err) {
          result.warnings.push(`failed to link ${rel}: ${errMsg(err)}`)
          continue
        }
        if (!manifest.paths.includes(rel)) manifest.paths.push(rel)
        manifest.records[rel] = { kind: 'symlink', target: path.resolve(source) }
        result.linked.push(rel)
        changed = true
      }
    }
  }
  // 2. Links no longer wanted (carrying off, an entry the person removed).
  for (const rel of [...manifest.paths]) {
    if (wanted.has(rel) || !isUserScopeLink(scoped, rel)) continue
    try {
      fs.unlinkSync(path.join(worktreePath, ...rel.split('/')))
    } catch (err) {
      result.warnings.push(`failed to remove ${rel}: ${errMsg(err)}`)
      continue
    }
    manifest.paths = manifest.paths.filter((entry) => entry !== rel)
    delete manifest.records[rel]
    result.removed.push(rel)
    changed = true
  }

  if (input.providerDir === '.claude') {
    // 3. The instructions rule (a Desktop-generated path).
    const generated: GeneratedOverlayResult = { written: [], removed: [], warnings: result.warnings }
    const rule = input.carry && input.instructions !== null ? [{ rel: USER_INSTRUCTIONS_RULE_PATH, content: input.instructions }] : []
    if (applyGeneratedFiles(worktreePath, manifest, rule, rule.length ? [] : [USER_INSTRUCTIONS_RULE_PATH], generated)) changed = true
    result.removed.push(...generated.removed)

    // 4. Hooks and enabled plugins in the managed local settings, beside the policy hook.
    const next = input.carry ? input.settings : null
    const previous = manifest.carried ?? null
    const dest = path.join(worktreePath, ...MANAGED_LOCAL_SETTINGS.split('/'))
    const record = manifest.records[MANAGED_LOCAL_SETTINGS]
    const managed = manifest.paths.includes(MANAGED_LOCAL_SETTINGS) && !!record && matchesOverlayManifestRecord(dest, MANAGED_LOCAL_SETTINGS, record)
    if (!managed) {
      if (next) {
        result.settings = 'not-managed'
        result.warnings.push(`${MANAGED_LOCAL_SETTINGS} is not managed by Specrails in this worktree; your hooks and plugins are not carried`)
      }
    } else {
      const live = readJsonObject(dest) ?? {}
      const rendered = mergeCarriedSettings(stripCarriedSettings(live, previous), next)
      try {
        const body = `${JSON.stringify(rendered, null, 2)}\n`
        if (fs.readFileSync(dest, 'utf8') !== body) {
          fs.writeFileSync(dest, body, { mode: 0o600 })
          const updated = overlayManifestRecordFor(dest, MANAGED_LOCAL_SETTINGS)
          if (updated) manifest.records[MANAGED_LOCAL_SETTINGS] = updated
          changed = true
        }
        if (stableJson(previous) !== stableJson(next)) {
          if (next) manifest.carried = next
          else delete manifest.carried
          changed = true
        }
        result.settings = next ? 'carried' : 'none'
      } catch (err) {
        result.warnings.push(`failed to write ${MANAGED_LOCAL_SETTINGS}: ${errMsg(err)}`)
      }
    }
  }

  if (changed) writeManifest(manifestPath, manifest, result.warnings)
  return result
}
