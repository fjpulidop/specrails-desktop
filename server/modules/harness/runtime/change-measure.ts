/**
 * What a Spec's work changed, measured by Specrails from git and never taken from
 * what the agent says: the files that differ from the commit the work started from,
 * the tests that existed before and were touched, and what moved between two
 * moments of the work.
 *
 * Nothing here writes to the working tree or to its index: a snapshot is a tree
 * object built through a temporary index.
 */
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

export const CHANGED_FILES_LIMIT = 400

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): string {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
}
const lines = (text: string): string[] => text.split('\n').map(line => line.trim()).filter(Boolean)

/**
 * The content of a checkout as it is now, as a tree: tracked changes and files git
 * does not ignore, whether or not anything is committed or staged. `exclude` names
 * paths that are not the work (what Specrails put in the checkout): they stay as the
 * commit has them, which for what was never committed means absent.
 */
export function snapshotTree(repoPath: string, exclude: readonly string[] = []): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-tree-'))
  const env = { GIT_INDEX_FILE: path.join(directory, 'index') }
  try {
    git(repoPath, ['read-tree', 'HEAD'], env)
    // A plain add: an exclusion in its pathspec fails the whole command when it names an ignored path.
    git(repoPath, ['add', '-A'], env)
    for (let index = 0; index < exclude.length; index += EXCLUDE_BATCH) {
      git(repoPath, ['reset', '-q', 'HEAD', '--', ...exclude.slice(index, index + EXCLUDE_BATCH).map(entry => `:(top,literal)${entry}`)], env)
    }
    return git(repoPath, ['write-tree'], env).trim()
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
}
const EXCLUDE_BATCH = 200

export interface ChangedFile { path: string; status: 'added' | 'modified' | 'deleted' }
/** What differs between a commit or tree and another tree (default: the checkout as it is now, whole). */
export function changesBetween(repoPath: string, from: string, to: string = snapshotTree(repoPath)): ChangedFile[] {
  return lines(git(repoPath, ['diff', '--name-status', '--no-renames', from, to])).map(line => {
    const [code, ...rest] = line.split('\t')
    return { path: rest.join('\t'), status: code === 'A' ? 'added' as const : code === 'D' ? 'deleted' as const : 'modified' as const }
  }).filter(file => file.path)
}

/** A path that reads as a test in the conventions of most stacks. A heuristic: it only decides what the reviewer is asked to look at. */
const TEST_PATH = /(^|\/)(tests?|__tests__|specs?|e2e|integration[-_]tests?)\/|(^|\/)test_[^/]+\.py$|[._-](test|spec|tests|e2e)\.[a-z0-9]+$|_test\.(go|py|rb|rs|dart|exs?|c|cc|cpp)$|Tests?\.(java|kt|cs|swift)$/i
export function isTestPath(file: string): boolean { return TEST_PATH.test(file.replace(/\\/g, '/')) }

export interface MeasuredChange { files: string[]; truncated: boolean; touchedTests: string[]; tree: string }
/** What the work in a checkout changed since `baseSha`, with the tests that existed then and were modified or removed. */
export function measureChange(repoPath: string, baseSha: string, exclude: readonly string[] = []): MeasuredChange {
  const tree = snapshotTree(repoPath, exclude)
  const changed = changesBetween(repoPath, baseSha, tree)
  return { tree, files: changed.slice(0, CHANGED_FILES_LIMIT).map(file => `${file.path}${file.status === 'modified' ? '' : ` (${file.status})`}`), truncated: changed.length > CHANGED_FILES_LIMIT,
    touchedTests: changed.filter(file => file.status !== 'added' && isTestPath(file.path)).map(file => `${file.path}${file.status === 'deleted' ? ' (removed)' : ''}`) }
}
