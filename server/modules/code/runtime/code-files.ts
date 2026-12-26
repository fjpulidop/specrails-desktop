/**
 * What of a repository may be read, and how: the deny-list, path safety, what Git ignores, a bounded read of
 * one file and a bounded walk of the tree. Every surface that shows code goes through it.
 */
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { BUILD_DIRS } from '../../../build-dirs'
import { legacyRepositoryKind } from '../../../project-repositories'
import { gitInvocationEnv } from '../../../util/git-invocation'
import { gitExecEnv } from './file-provenance'

export const DEFAULT_MAX_TREE_ENTRIES = 20_000
export const DEFAULT_TREE_SCAN_MS = 5_000
const TREE_YIELD_EVERY = 128
const GIT_IGNORE_CHUNK = 1_000
/** The largest file that is read as text. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024

/** Read a regular file through one descriptor with a hard byte ceiling, even
 * if a writer grows it after stat. Never interpret a truncated read as text. */
export async function readBoundedSource(abs: string, maxBytes: number): Promise<Buffer | 'too-large' | 'not-file'> {
  const before = await fs.promises.stat(abs)
  if (!before.isFile()) return 'not-file'
  if (before.size > maxBytes) return 'too-large'
  // A FIFO swapped in between stat/open must not hang an agent request. fstat
  // below still validates the descriptor before any bytes are read.
  const flags = fs.constants.O_RDONLY | (process.platform === 'win32' ? 0 : fs.constants.O_NONBLOCK)
  const handle = await fs.promises.open(abs, flags)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) return 'not-file'
    if (stat.size > maxBytes) return 'too-large'
    const buffer = Buffer.alloc(Math.min(stat.size + 1, maxBytes + 1))
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) return buffer.subarray(0, offset)
      offset += bytesRead
    }
    // Filled the extra byte: the file changed while reading. Retry a fresh
    // snapshot instead of serving content whose completeness is unknown.
    return 'too-large'
  } finally { await handle.close() }
}

// Hard-coded app deny-list (mirrors design D8). Dotfiles are excluded by name
// prefix; build/dep dirs come from the shared BUILD_DIRS set (node_modules, dist,
// build, out, coverage, target, vendor) so the on-demand tree walk skips the same
// heavy trees the file-summary watcher prunes; extensions handled below.
const DENY_EXTS = new Set(['.lock', '.log'])
// Secret-bearing extensions/names blocked as defense-in-depth so credentials are
// never served to the (non-developer) reader even if .gitignore is missing or git
// is unavailable. Kept conservative to avoid hiding ordinary source files.
const SECRET_EXTS = new Set(['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks'])
const SECRET_NAMES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'])
const DENY_NAMES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'])

function isDenied(entryName: string): boolean {
  // Dotfiles (.env, .npmrc, .netrc, .git, …) are denied wholesale by prefix.
  if (entryName.startsWith('.')) return true
  // Case-insensitive for dir/lockfile names: macOS (APFS) and Windows (NTFS) are
  // case-insensitive, so `Node_Modules` / `Package-Lock.json` resolve to the same
  // denied path on disk and must not slip past the policy.
  const lower = entryName.toLowerCase()
  if (BUILD_DIRS.has(lower)) return true
  const ext = path.extname(lower)
  if (DENY_EXTS.has(ext) || SECRET_EXTS.has(ext)) return true
  if (DENY_NAMES.has(lower) || SECRET_NAMES.has(lower)) return true
  return false
}

// Apply the deny-list to ANY segment of a relative path so the policy is the
// single source of truth across every surface (tree walk, touched-by-ai list,
// and the content endpoints) — not just the top-level `all` walk.
export function isDeniedRelPath(rel: string): boolean {
  return rel.split(/[\\/]/).filter((segment) => segment !== '' && segment !== '.').some(isDenied)
}

// Normalize a client-supplied relative path to POSIX separators so summary
// (sha256 of relPath), provenance (git always emits '/'), and content lookups
// all key off ONE canonical form regardless of the request's separator style.
export function normalizeRel(rel: string): string {
  return rel.split(/[\\/]/).filter((seg) => seg.length > 0).join('/')
}

// Return the subset of `relPaths` that git considers ignored (honours nested
// .gitignore, excludes tracked files — exactly the set we must hide). One batched
// `git check-ignore` spawn. Best-effort: any git failure (no repo, no git) → no
// paths reported, so the deny-list remains the only filter. `check-ignore` exits
// 1 ("none ignored") which execFileSync throws on — the matched list still lands
// on stdout, so both branches read stdout.
export async function gitIgnoredSet(projectPath: string, relPaths: string[], maxDurationMs = Number.POSITIVE_INFINITY): Promise<Set<string> & { incomplete?: boolean }> {
  if (relPaths.length === 0) return new Set()
  if (legacyRepositoryKind(projectPath) === 'folder') return new Set()
  const ignored: Set<string> & { incomplete?: boolean } = new Set()
  const excludeUnverified = (offset: number) => {
    ignored.incomplete = true
    for (const rel of relPaths.slice(offset)) ignored.add(rel)
  }
  const deadline = Date.now() + maxDurationMs
  for (let offset = 0; offset < relPaths.length; offset += GIT_IGNORE_CHUNK) {
    if (Date.now() >= deadline) { excludeUnverified(offset); break }
    const chunk = relPaths.slice(offset, offset + GIT_IGNORE_CHUNK)
    const result = await new Promise<{ stdout: string; complete: boolean }>((resolve) => {
      let stdout = ''
      let settled = false
      let overflow = false
      const child = spawn('git', ['check-ignore', '--stdin', '-z'], { cwd: projectPath, stdio: ['pipe', 'pipe', 'ignore'], env: gitInvocationEnv(gitExecEnv(), ['check-ignore', '--stdin', '-z']) })
      const finish = (complete: boolean) => { if (!settled) { settled = true; resolve({ stdout, complete: complete && !overflow }) } }
      const timer = setTimeout(() => { try { child.kill('SIGTERM') } catch { /* gone */ }; finish(false) }, Math.min(5_000, Math.max(1, deadline - Date.now())))
      timer.unref?.()
      child.stdout?.on('data', (data: Buffer) => {
        if (stdout.length < 4 * 1024 * 1024) stdout += data.toString('utf8')
        else overflow = true
      })
      child.once('error', () => { clearTimeout(timer); finish(false) })
      child.once('close', code => { clearTimeout(timer); finish(code === 0 || code === 1) })
      child.stdin?.on('error', () => { /* git may exit before reading stdin */ })
      child.stdin?.end(chunk.join('\0') + '\0')
    })
    if (!result.complete) { excludeUnverified(offset); break }
    for (const rel of result.stdout.split('\0')) if (rel) ignored.add(rel)
  }
  return ignored
}

export interface TreeScanResult {
  entries: Array<{ rel: string; isDir: boolean; size: number | null; mtime: number | null }>
  truncated: boolean
  reason: 'entry-limit' | 'time-limit' | 'read-errors' | null
  visited: number
  durationMs: number
  maxEntries: number
  maxDurationMs: number
}

export function positiveEnvInt(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export async function listAllEntries(projectPath: string, budget?: { maxEntries: number; maxDurationMs: number }): Promise<TreeScanResult> {
  const started = Date.now()
  const maxEntries = Math.min(positiveEnvInt('SPECRAILS_CODE_TREE_MAX_ENTRIES', DEFAULT_MAX_TREE_ENTRIES), budget?.maxEntries ?? Infinity)
  const maxMs = Math.min(positiveEnvInt('SPECRAILS_CODE_TREE_MAX_MS', DEFAULT_TREE_SCAN_MS), budget?.maxDurationMs ?? Infinity)
  const out: Array<{ rel: string; isDir: boolean; size: number | null; mtime: number | null }> = []
  const stack: string[] = [projectPath]
  let visited = 0
  let reason: TreeScanResult['reason'] = null
  while (stack.length > 0) {
    if (visited >= maxEntries) { reason = 'entry-limit'; break }
    if (Date.now() - started >= maxMs) { reason = 'time-limit'; break }
    const dir = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      reason ??= 'read-errors'
      continue
    }
    for (const entry of entries) {
      visited += 1
      if (visited % TREE_YIELD_EVERY === 0) await new Promise<void>((resolve) => setImmediate(resolve))
      if (visited >= maxEntries) { reason = 'entry-limit'; break }
      if (Date.now() - started >= maxMs) { reason = 'time-limit'; break }
      if (isDenied(entry.name)) continue
      const abs = path.join(dir, entry.name)
      // Normalize to POSIX so provenance/summary lookups (which are '/'-keyed)
      // match on Windows, where path.relative emits backslashes.
      const rel = normalizeRel(path.relative(projectPath, abs))
      if (entry.isDirectory()) {
        out.push({ rel, isDir: true, size: null, mtime: null })
        stack.push(abs)
      } else if (entry.isFile()) {
        let size: number | null = null
        let mtime: number | null = null
        try {
          const st = await fs.promises.stat(abs)
          size = st.size
          mtime = st.mtimeMs
        } catch {
          // ignore
        }
        out.push({ rel, isDir: false, size, mtime })
      }
    }
  }
  // Drop gitignored files (honours the documented .gitignore-respect contract).
  // Directories are kept — git can't report an ignored dir without its files, and
  // an empty dir node is harmless; its ignored children are already filtered.
  const files = out.filter((e) => !e.isDir).map((e) => e.rel)
  const ignored = await gitIgnoredSet(projectPath, files, budget ? Math.max(1, maxMs - (Date.now() - started)) : Infinity)
  if (ignored.incomplete) reason ??= 'read-errors'
  const filtered = ignored.size > 0 ? out.filter((e) => e.isDir || !ignored.has(e.rel)) : out
  filtered.sort((a, b) => a.rel.localeCompare(b.rel))
  return {
    entries: filtered,
    truncated: reason !== null,
    reason,
    visited,
    durationMs: Date.now() - started,
    maxEntries,
    maxDurationMs: maxMs,
  }
}

export function resolveSafePath(projectPath: string, relPath: string): string | null {
  // Reject absolute paths and any path with explicit traversal segments before
  // we ever hit the filesystem. resolve() can collapse `..` legally so we still
  // verify the prefix below.
  if (path.isAbsolute(relPath)) return null
  const resolved = path.resolve(projectPath, relPath)
  const root = projectPath.endsWith(path.sep) ? projectPath : projectPath + path.sep
  if (resolved !== projectPath && !resolved.startsWith(root)) return null

  // Symlink hardening: the lexical check above is defeated by an in-tree symlink
  // whose target escapes the project (e.g. `link -> /etc/passwd`). Verify the
  // REAL path stays under the REAL project root. Walk up to the nearest existing
  // ancestor (so not-yet-created paths — used by the not-found banner and the
  // regenerate endpoint — still validate), realpath it, then re-append the
  // missing suffix.
  let realRoot: string
  try {
    realRoot = fs.realpathSync.native(projectPath)
  } catch {
    // Project root itself is uncanonicalisable — fail CLOSED. Returning the
    // lexical path here would silently drop the symlink-escape hardening (the
    // lexical check alone is defeatable by an in-tree symlink pointing outside
    // the project). Reading any file is pointless if the root can't resolve.
    return null
  }
  const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep
  let probe = resolved
  const suffix: string[] = []
  for (;;) {
    try {
      const realProbe = fs.realpathSync.native(probe)
      const realFull = suffix.length > 0
        ? path.join(realProbe, ...suffix.slice().reverse())
        : realProbe
      if (realFull !== realRoot && !realFull.startsWith(realRootWithSep)) return null
      return resolved
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return null
      const parent = path.dirname(probe)
      if (parent === probe) return null // hit filesystem root without resolving
      suffix.push(path.basename(probe))
      probe = parent
    }
  }
}
