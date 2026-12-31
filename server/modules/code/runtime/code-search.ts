/**
 * Search over the text of one repository: a text as it is written, or a pattern when it is asked for.
 *
 * In a Git repository `git grep` looks at every tracked file and every new one that is not ignored, however many
 * there are. A folder without Git is walked instead, within a budget. Either way, whatever was left out is said
 * with its reason: an empty answer that was cut proves nothing.
 */
import fs from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import { spawn } from 'child_process'
import { BUILD_DIRS } from '../../../build-dirs'
import { legacyRepositoryKind } from '../../../project-repositories'
import { gitInvocationEnv } from '../../../util/git-invocation'
import { hasAt } from './code-at'
import { gitExecEnv } from './file-provenance'
import { MAX_FILE_BYTES, gitIgnoredSet, isDeniedRelPath, listAllEntries, normalizeRel, positiveEnvInt, readBoundedSource, resolveSafePath, type TreeScanResult } from './code-files'

/** A folder without Git: how much of it one search reads. */
const MAX_WALK_FILES = 1_000
const MAX_WALK_BYTES = 8 * 1024 * 1024
const MAX_WALK_MS = 2_000
const MAX_GIT_MS = 10_000
/** What one search takes from Git before it stops counting: a query as common as a single letter. */
const MAX_GIT_OUTPUT = 64 * 1024 * 1024
const MAX_LINE_BYTES = 4 * 1024 * 1024

export interface CodeSearchInput {
  query: string
  /** `query` is a regular expression, which only Git reads: it runs apart and ends when its time does. */
  regex?: boolean
  caseSensitive?: boolean
  /** A folder or a file of the repository; absent, all of it. */
  path?: string
  limit: number
  /** A commit of it to look in, whatever the folder holds. */
  at?: string
}
export interface CodeSearchMatch { path: string; lineNumber: number; column: number; snippet: string; snippetTruncated: boolean; fileHash?: string }
export interface CodeSearchResult {
  matches: CodeSearchMatch[]
  /** How many lines there are in all, and in how many files; null when the search stopped before it could tell. */
  total: number | null
  files: number
  /** The query was written `a|b` and nothing has that text: these are the lines with any of them. */
  anyOf?: string[]
  /** It was looked for as the pattern it is. Absent when one was asked for: it is not a pattern, or there is no Git that reads it, and it was looked for as text. */
  regex?: true
  truncated: boolean
  truncationReasons: string[]
  scan: Record<string, unknown>
}
export type CodeSearchRefusal = 'path-not-found' | 'path-excluded' | 'not-a-file-or-folder' | 'unavailable'
interface SearchOptions {
  signal?: AbortSignal
  maxDurationMs?: number
  /** The tree of `path`, for whoever already has it: only a folder without Git is walked. */
  listEntries?: () => Promise<TreeScanResult>
}

/** What a query written as a pattern asks for: each part of `a|b` or `a\|b`, and a mark without the backslash before it (`save\(`). Nothing when it is not one. */
function alternativesOf(query: string): string[] {
  const parts = query.split(/\\?\|/).map(part => part.replace(/\\([^\p{L}\p{N}\s])/gu, '$1').trim())
  return parts.every(part => part.length > 1) && (parts.length > 1 || parts[0] !== query.trim()) ? [...new Set(parts)] : []
}

/** Where a line says any of these, or -1. */
function columnOf(line: string, needles: readonly string[], caseSensitive: boolean): number {
  const text = caseSensitive ? line : line.toLowerCase()
  const found = needles.map(needle => text.indexOf(caseSensitive ? needle : needle.toLowerCase())).filter(index => index >= 0)
  return found.length ? Math.min(...found) : -1
}
function matchAt(rel: string, lineNumber: number, line: string, position: number): CodeSearchMatch {
  const from = Math.max(0, position - 80), to = Math.min(line.length, from + 320)
  return { path: rel, lineNumber, column: position + 1, snippet: line.slice(from, to), snippetTruncated: from > 0 || to < line.length }
}

/** Dot files and build output, for Git to skip them; `isDeniedRelPath` still judges every line. */
const NOT_SEARCHED = [':(exclude,glob)**/.*', ':(exclude,glob)**/.*/**', ...[...BUILD_DIRS].map(name => `:(exclude,glob)**/${name}/**`)]

/** `git grep` compares letters by the language of its environment: without one, `É` and `é` are different. */
function searchEnv(args: readonly string[]): NodeJS.ProcessEnv {
  const env = { ...gitInvocationEnv(gitExecEnv(), args) }
  if (!/utf-?8/i.test(env.LC_ALL || env.LC_CTYPE || env.LANG || '')) env.LC_ALL = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8'
  return env
}

interface GitLines { matches: CodeSearchMatch[]; total: number; files: Set<string>; stopped?: 'time-limit' | 'output-limit' | 'cancelled' }
/** Every line of the repository with one of `needles`, or that the pattern describes; null when Git cannot say. */
function gitGrep(root: string, needles: readonly string[], input: CodeSearchInput, maxMs: number, signal?: AbortSignal): Promise<GitLines | null> {
  const args = ['-c', 'grep.fullName=false', 'grep', input.regex ? '-P' : '-F', '-I', '-n', '-z', ...(input.at ? [] : ['--untracked']), '--no-recurse-submodules', input.regex ? '--column' : '--no-column', '--no-color', ...(input.caseSensitive ? [] : ['-i']),
    ...needles.flatMap(needle => ['-e', needle]), ...(input.at ? [input.at] : []), '--', input.path ? `:(literal)${input.path}` : '.', ...NOT_SEARCHED]
  /** In a commit, every path comes with its name in front. */
  const named = input.at ? input.at.length + 1 : 0
  return new Promise(resolve => {
    const found: GitLines = { matches: [], total: 0, files: new Set() }
    let pending: Buffer = Buffer.alloc(0), read = 0, settled = false
    const afterDigits = (from: number): number => { let to = from; while (to < pending.length && pending[to] >= 48 && pending[to] <= 57) to++; return to }
    const child = spawn('git', args, { cwd: root, env: searchEnv(args), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    const finish = (answer: GitLines | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(answer)
    }
    const stop = (reason: NonNullable<GitLines['stopped']>): void => {
      found.stopped = reason
      try { child.kill('SIGTERM') } catch { /* gone */ }
      finish(found)
    }
    const onAbort = (): void => stop('cancelled')
    const timer = setTimeout(() => stop('time-limit'), maxMs)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return
      read += chunk.length
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
      let from = 0
      // Each line is `<path> NUL <number> NUL <text> LF`; of a pattern, `<path> NUL <number> NUL <byte of the line> NUL <text> LF`.
      for (;;) {
        const pathEnd = pending.indexOf(0, from)
        if (pathEnd < 0) break
        const numberEnd = afterDigits(pathEnd + 1), textFrom = input.regex ? afterDigits(numberEnd + 1) : numberEnd
        const lineEnd = textFrom < pending.length ? pending.indexOf(10, textFrom + 1) : -1
        if (lineEnd < 0) break
        const rel = pending.toString('utf8', from + named, pathEnd)
        if (!isDeniedRelPath(rel)) {
          found.total++
          found.files.add(rel)
          if (found.matches.length < input.limit) {
            const line = pending.toString('utf8', textFrom + 1, lineEnd).replace(/\r$/, '')
            const position = input.regex ? pending.toString('utf8', textFrom + 1, textFrom + Number(pending.toString('utf8', numberEnd + 1, textFrom))).length : columnOf(line, needles, input.caseSensitive === true)
            found.matches.push(matchAt(rel, Number(pending.toString('utf8', pathEnd + 1, numberEnd)), line, Math.max(0, position)))
          }
        }
        from = lineEnd + 1
      }
      pending = pending.subarray(from)
      if (read > MAX_GIT_OUTPUT || pending.length > MAX_LINE_BYTES) stop('output-limit')
    })
    child.once('error', () => finish(null))
    // 1: nothing found. Anything else is Git saying it cannot search here.
    child.once('close', code => finish(code === 0 || code === 1 ? found : null))
    if (signal?.aborted) onAbort()
  })
}

/** Leaves out what a link takes outside the repository, and says which version of each file the lines are from. */
async function withHashes(root: string, matches: readonly CodeSearchMatch[]): Promise<CodeSearchMatch[]> {
  const hashes = new Map<string, string | null | undefined>()
  for (const { path: rel } of matches) {
    if (hashes.has(rel)) continue
    const abs = resolveSafePath(root, rel)
    if (!abs) { hashes.set(rel, null); continue }
    const data = await readBoundedSource(abs, MAX_FILE_BYTES).catch(() => 'not-file' as const)
    hashes.set(rel, typeof data === 'string' ? undefined : createHash('sha256').update(data).digest('hex'))
  }
  return matches.filter(match => hashes.get(match.path) !== null).map(match => ({ ...match, ...(hashes.get(match.path) ? { fileHash: hashes.get(match.path)! } : {}) }))
}

/** Repositories inside this one, its submodules and whole ones that nobody added to it: `git grep` passes them by. */
async function innerRepositories(root: string): Promise<string[]> {
  const names = await fs.promises.readdir(root, { withFileTypes: true }).then(entries => entries.filter(entry => entry.isDirectory()).map(entry => entry.name), () => [])
  const modules = await fs.promises.readFile(path.join(root, '.gitmodules'), 'utf8').then(text => [...text.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map(match => normalizeRel(match[1])), () => [])
  const inside = [...new Set([...names, ...modules])].filter(rel => !isDeniedRelPath(rel) && resolveSafePath(root, rel) && fs.existsSync(path.join(root, rel, '.git')))
  const ignored = await gitIgnoredSet(root, inside, MAX_WALK_MS)
  return inside.filter(rel => !ignored.has(rel))
}

/** The lines of a repository and of the ones inside it; null when Git cannot say. */
async function gitLines(root: string, needles: readonly string[], input: CodeSearchInput, left: () => number, signal?: AbortSignal): Promise<GitLines | null> {
  if (input.at) return gitGrep(root, needles, input, left(), signal)
  const inner = await innerRepositories(root)
  const under = (outer: string, rel: string): string | undefined => rel === outer ? '' : rel.startsWith(`${outer}/`) ? rel.slice(outer.length + 1) : undefined
  const within = input.path ? inner.find(rel => under(rel, input.path!) !== undefined) : undefined
  const parts = within ? [{ rel: within, path: under(within, input.path!) || undefined }] : [{ rel: '', path: input.path }, ...inner.filter(rel => !input.path || under(input.path, rel) !== undefined).map(rel => ({ rel, path: undefined }))]
  const found = await Promise.all(parts.map(async part => {
    const here = { ...input, path: part.path }
    const lines = part.rel ? await gitLines(path.join(root, part.rel), needles, here, left, signal) : await gitGrep(root, needles, here, left(), signal)
    const placed = (rel: string): string => part.rel ? `${part.rel}/${rel}` : rel
    return lines && { ...lines, matches: lines.matches.map(match => ({ ...match, path: placed(match.path) })), files: new Set([...lines.files].map(placed)) }
  }))
  if (!found[0]) return null
  const all = found.filter(lines => lines !== null)
  return { matches: all.flatMap(lines => lines.matches).slice(0, input.limit), total: all.reduce((sum, lines) => sum + lines.total, 0), files: new Set(all.flatMap(lines => [...lines.files])), stopped: all.find(lines => lines.stopped)?.stopped }
}

async function searchGit(root: string, input: CodeSearchInput, options: SearchOptions): Promise<CodeSearchResult | null> {
  const started = Date.now(), maxDurationMs = Math.min(positiveEnvInt('SPECRAILS_CODE_SEARCH_MAX_MS', MAX_GIT_MS), options.maxDurationMs ?? MAX_GIT_MS)
  const left = (): number => Math.max(1, maxDurationMs - (Date.now() - started))
  let found = await gitLines(root, [input.query], input, left, options.signal)
  // It is no pattern, or this Git was built without them: it is looked for as the text it is.
  if (!found) return input.regex ? searchGit(root, { ...input, regex: false }, options) : null
  let anyOf: string[] | undefined
  if (!found.total && !found.stopped && !input.regex) {
    const alternatives = alternativesOf(input.query)
    const other = alternatives.length ? await gitLines(root, alternatives, input, left, options.signal) : null
    if (other?.total) { found = other; anyOf = alternatives }
  }
  const reasons = [...(found.stopped ? [found.stopped] : []), ...(found.total > input.limit ? ['match-limit'] : [])]
  return { matches: input.at ? found.matches : await withHashes(root, found.matches), total: found.stopped ? null : found.total, files: found.files.size, ...(anyOf ? { anyOf } : {}), ...(input.regex ? { regex: true } : {}), truncated: reasons.length > 0, truncationReasons: reasons, scan: { durationMs: Date.now() - started, maxDurationMs } }
}

async function searchFolder(root: string, input: CodeSearchInput, options: SearchOptions): Promise<CodeSearchResult> {
  const scan = await (options.listEntries ?? (() => scanOf(root, input.path, options.maxDurationMs)))()
  const candidates = scan.entries.filter(entry => !entry.isDir && (!input.path || entry.rel === input.path || entry.rel.startsWith(`${input.path}/`)))
  const maxFiles = Math.min(positiveEnvInt('SPECRAILS_CODE_SEARCH_MAX_FILES', MAX_WALK_FILES), MAX_WALK_FILES)
  const maxBytes = Math.min(positiveEnvInt('SPECRAILS_CODE_SEARCH_MAX_BYTES', MAX_WALK_BYTES), MAX_WALK_BYTES)
  const maxMs = Math.min(positiveEnvInt('SPECRAILS_CODE_SEARCH_MAX_MS', MAX_WALK_MS), options.maxDurationMs ?? MAX_WALK_MS)
  const started = Date.now()
  const reasons = new Set<string>(scan.reason ? [`tree-${scan.reason}`] : [])
  const skipped = { binary: 0, tooLarge: 0, unreadable: 0, excluded: 0 }
  // The tree may come from a cache: the ignore rules are asked again, so that nothing excluded since is shown.
  const ignored = await gitIgnoredSet(root, candidates.slice(0, maxFiles).map(entry => entry.rel), maxMs)
  if (ignored.incomplete) reasons.add('ignore-rules-unavailable')
  const alternatives = alternativesOf(input.query)
  const literal: CodeSearchMatch[] = [], other: CodeSearchMatch[] = []
  let scannedFiles = 0, bytesRead = 0
  search: for (const entry of candidates) {
    if (options.signal?.aborted) { reasons.add('cancelled'); break }
    if (Date.now() - started >= maxMs) { reasons.add('time-limit'); break }
    if (scannedFiles >= maxFiles) { reasons.add('file-limit'); break }
    if (bytesRead >= maxBytes) { reasons.add('byte-limit'); break }
    scannedFiles++
    const abs = resolveSafePath(root, entry.rel)
    if (!abs || isDeniedRelPath(entry.rel) || ignored.has(entry.rel)) { skipped.excluded++; continue }
    try {
      const data = await readBoundedSource(abs, Math.min(MAX_FILE_BYTES, maxBytes - bytesRead))
      if (data === 'too-large') { skipped.tooLarge++; reasons.add('oversized-or-changing-files'); continue }
      if (data === 'not-file') { skipped.unreadable++; reasons.add('unreadable-files'); continue }
      bytesRead += data.length
      if (data.includes(0)) { skipped.binary++; continue }
      const lines = data.toString('utf8').split('\n')
      let hash: string | undefined
      for (let index = 0; index < lines.length; index++) {
        if (index % 128 === 0 && Date.now() - started >= maxMs) { reasons.add('time-limit'); break search }
        const line = lines[index].replace(/\r$/, '')
        const position = columnOf(line, [input.query], input.caseSensitive === true)
        const loose = position < 0 && other.length <= input.limit ? columnOf(line, alternatives, input.caseSensitive === true) : -1
        if (position < 0 && loose < 0) continue
        if (literal.length >= input.limit) { reasons.add('match-limit'); break search }
        hash ??= createHash('sha256').update(data).digest('hex')
        ;(position < 0 ? other : literal).push({ ...matchAt(entry.rel, index + 1, line, position < 0 ? loose : position), fileHash: hash })
      }
    } catch { skipped.unreadable++; reasons.add('unreadable-files') }
  }
  const instead = !literal.length && other.length > 0
  if (instead && other.length > input.limit) reasons.add('match-limit')
  const matches = (instead ? other : literal).slice(0, input.limit)
  return { matches, total: reasons.size ? null : matches.length, files: new Set(matches.map(match => match.path)).size, ...(instead ? { anyOf: alternatives } : {}), truncated: reasons.size > 0, truncationReasons: [...reasons],
    scan: { candidateFiles: candidates.length, scannedFiles, bytesRead, durationMs: Date.now() - started, maxFiles, maxBytes, maxDurationMs: maxMs, skipped, treeTruncated: scan.truncated } }
}

/** The files a folder without Git holds under `rel`. Narrowing narrows the walk itself: filtering one that was already cut would never find a later folder. */
async function scanOf(root: string, rel = '', maxDurationMs?: number): Promise<TreeScanResult> {
  const scan = await listAllEntries(rel ? path.join(root, rel) : root, maxDurationMs ? { maxEntries: Infinity, maxDurationMs } : undefined)
  return rel ? { ...scan, entries: scan.entries.map(entry => ({ ...entry, rel: `${rel}/${entry.rel}` })) } : scan
}

/** The lines of a repository that say `query`, or why that part of it cannot be searched. `path` has already been checked (`resolveSafePath`, `isDeniedRelPath`). */
export async function searchCode(root: string, input: CodeSearchInput, options: SearchOptions = {}): Promise<CodeSearchResult | { refused: CodeSearchRefusal }> {
  const rel = input.path ? normalizeRel(input.path).replace(/^(\.\/)+/, '') : ''
  const narrowed = { ...input, path: rel && rel !== '.' ? rel : undefined }
  if (input.at) {
    if (narrowed.path && !await hasAt(root, input.at, narrowed.path)) return { refused: 'path-not-found' }
    return await searchGit(root, narrowed, options) ?? { refused: 'unavailable' }
  }
  let file: fs.Stats | undefined
  if (narrowed.path) {
    try { file = await fs.promises.stat(path.join(root, narrowed.path)) } catch (error) { return { refused: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'path-not-found' : 'unavailable' } }
    if (!file.isDirectory() && !file.isFile()) return { refused: 'not-a-file-or-folder' }
    if ((await gitIgnoredSet(root, [narrowed.path], options.maxDurationMs)).has(narrowed.path)) return { refused: 'path-excluded' }
  }
  if (legacyRepositoryKind(root) === 'git') {
    const found = await searchGit(root, narrowed, options)
    if (found) return found
  }
  const one = file?.isFile() ? file : undefined
  return searchFolder(root, narrowed, one ? { ...options, listEntries: async () => ({ entries: [{ rel: narrowed.path!, isDir: false, size: one.size, mtime: one.mtimeMs }], truncated: false, reason: null, visited: 1, durationMs: 0, maxEntries: 1, maxDurationMs: 0 }) } : options)
}
