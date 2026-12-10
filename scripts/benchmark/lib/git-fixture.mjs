// Deterministic git fixtures for the quality corpus: a repository whose `main`
// is a base tree and whose `candidate` branch is one commit on top of it. Author,
// committer and dates are fixed, so the same files always give the same commit
// ids. Nothing here reaches a network or a remote.

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const IDENTITY = { GIT_AUTHOR_NAME: 'bench', GIT_AUTHOR_EMAIL: 'bench@example.invalid', GIT_COMMITTER_NAME: 'bench', GIT_COMMITTER_EMAIL: 'bench@example.invalid' }
const BASE_DATE = '2026-01-05T10:00:00Z'
const CANDIDATE_DATE = '2026-01-05T11:00:00Z'

function git(args, cwd, date) {
  // The person's hooks, signing and templates must not change a fixture.
  const fixed = ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', '-c', 'init.templateDir=']
  const env = { ...process.env, ...IDENTITY, GIT_CONFIG_NOSYSTEM: '1', ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) }
  return execFileSync('git', [...fixed, ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim()
}

function assertRelative(rel) {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) throw new Error(`Fixture path "${rel}" must be relative and stay inside the repository`)
}

/** Write `files` (path → text) under `dir`; a `null` value deletes the path. */
export function writeTree(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    assertRelative(rel)
    const file = path.join(dir, rel)
    if (content === null) { fs.rmSync(file, { force: true }); continue }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
}

/**
 * Create `dir` as a repository with `base` committed on `main` and `change`
 * (path → new text, or null to delete) committed on `candidate`. `main` stays
 * checked out. Returns `{ dir, baseSha, headSha }`. Refuses an existing directory.
 */
export function createCandidateRepo(dir, { base, change, baseMessage = 'Initial import', message }) {
  if (fs.existsSync(dir)) throw new Error(`Refusing to overwrite ${dir}`)
  if (!change || !Object.keys(change).length) throw new Error('A candidate needs at least one changed path')
  fs.mkdirSync(dir, { recursive: true })
  writeTree(dir, base)
  git(['init', '-q', '-b', 'main'], dir)
  git(['add', '-A'], dir)
  git(['commit', '-qm', baseMessage], dir, BASE_DATE)
  const baseSha = git(['rev-parse', 'HEAD'], dir)
  git(['checkout', '-q', '-b', 'candidate'], dir)
  writeTree(dir, change)
  git(['add', '-A'], dir)
  git(['commit', '-qm', message], dir, CANDIDATE_DATE)
  const headSha = git(['rev-parse', 'HEAD'], dir)
  git(['checkout', '-q', 'main'], dir)
  return { dir, baseSha, headSha }
}

/** Unified diff of the candidate against its base. */
export function candidateDiff(dir, baseSha, headSha) {
  return git(['diff', '--no-color', `${baseSha}..${headSha}`], dir)
}

/** Export one commit's tree into a new scratch directory (no `.git`). */
export function exportTree(dir, sha, target) {
  fs.mkdirSync(target, { recursive: true })
  const tar = execFileSync('git', ['archive', '--format=tar', sha], { cwd: dir, maxBuffer: 256 * 1024 * 1024 })
  execFileSync('tar', ['-x', '-C', target], { input: tar })
  return target
}
