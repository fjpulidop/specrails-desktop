// Direct review of a seeded-defect case by any command-line reviewer: the
// candidate tree is exported into a scratch directory (no git history, no branch
// names), the prompt goes to the command's standard input, and its reply is read
// from standard output. This probes a model's review ability with the corpus'
// own prompt; it does NOT run the Specrails reviewer (the Intent hand-off cases do).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { exportTree } from './git-fixture.mjs'
import { reviewPrompt } from './seeded-defects.mjs'

/**
 * The reviewer's reply in a command's output: the first JSON object with a
 * `findings` list, also when it is wrapped in prose, in a code fence, or in a
 * CLI envelope whose `result` (or `response`) field holds the text. Null when there is none. Pure.
 */
export function extractReply(output, depth = 0) {
  const text = String(output ?? '')
  const end = text.lastIndexOf('}')
  if (end < 0 || depth > 3) return null
  for (let start = text.indexOf('{'); start >= 0 && start < end; start = text.indexOf('{', start + 1)) {
    let parsed
    try { parsed = JSON.parse(text.slice(start, end + 1)) } catch { continue }
    if (!parsed || typeof parsed !== 'object') continue
    if (Array.isArray(parsed.findings)) return { approved: typeof parsed.approved === 'boolean' ? parsed.approved : null, findings: parsed.findings }
    for (const key of ['result', 'response', 'text']) {
      if (typeof parsed[key] === 'string') { const inner = extractReply(parsed[key], depth + 1); if (inner) return inner }
    }
  }
  return null
}

/**
 * Review one case of a materialized corpus with `command` (run by `sh -c` in the
 * exported candidate tree). Returns a review row; a command that fails, times
 * out or gives no reply yields an `unscored` row with the reason.
 */
export function reviewCase(entry, { command, provider, model = null, trial = 1, timeoutMs = 600_000 }) {
  const row = { caseId: entry.id, provider, model, trial, at: new Date().toISOString() }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-corpus-'))
  const started = Date.now()
  try {
    exportTree(entry.repo, entry.headSha, dir)
    // A parent `node --test` must not adopt the reviewer as a subtest.
    const { NODE_TEST_CONTEXT: _parentRunner, ...env } = process.env
    const run = spawnSync('sh', ['-c', command], { cwd: dir, input: reviewPrompt(entry), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, env })
    row.seconds = Math.round((Date.now() - started) / 100) / 10
    // EPIPE: the reviewer ran but closed its input before reading the whole
    // prompt. Its exit status and output are still its answer.
    if (run.error && run.error.code !== 'EPIPE') return { ...row, unscored: run.error.code === 'ETIMEDOUT' ? `reviewer timed out after ${Math.round(timeoutMs / 1000)} s` : `reviewer did not start: ${run.error.message}` }
    if (run.status !== 0) return { ...row, unscored: `reviewer exited with ${run.status}: ${String(run.stderr ?? '').trim().slice(-200)}` }
    const reply = extractReply(run.stdout)
    if (!reply) return { ...row, unscored: 'no JSON reply with a findings list' }
    return { ...row, approved: reply.approved, findings: reply.findings }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
