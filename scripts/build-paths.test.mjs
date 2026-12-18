import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ALONE, DECIDE, NUDGE, PATHS, parseShortstat, summarize } from './benchmarks/build-paths.mjs'

test('the comparison has three paths and tells every agent the same thing: build it alone', () => {
  assert.deepEqual(PATHS, ['implement', 'intent', 'intent-helpers'])
  for (const text of [ALONE, DECIDE, NUDGE]) assert.match(text, /pre-hand-off passes/)
  // Nothing in what the agent is told favours a path or names a tool, a stack or a project.
  for (const text of [ALONE, DECIDE, NUDGE]) assert.doesNotMatch(text, /helper|sub-agent|rail|implement/i)
})

test('reads the size of what was built from git', () => {
  assert.deepEqual(parseShortstat(' 11 files changed, 358 insertions(+), 30 deletions(-)'), { files: 11, additions: 358, deletions: 30 })
  assert.deepEqual(parseShortstat(' 1 file changed, 1 insertion(+)'), { files: 1, additions: 1, deletions: 0 })
  assert.deepEqual(parseShortstat(''), { files: 0, additions: 0, deletions: 0 })
})

test('one comparable row per run, whatever the path', () => {
  const intent = summarize({
    path: 'intent-helpers', delivered: true, startedAt: '2026-12-18T10:00:00.000Z', endedAt: '2026-12-18T10:42:30.000Z', answers: 1, nudges: 0,
    usage: { processedTokens: 2_340_000, allTokens: 31_000_000, costUsd: 7.456, costEstimated: true },
    handOffs: [
      { correctionRounds: 2, reviews: [{ approved: false, score: 68, issues: 4 }, { approved: false, score: 80, issues: 1 }, { approved: true, score: 91, issues: 0 }] },
    ],
    preHandOffs: [{ verdict: 'failed' }, { verdict: 'passed' }],
    helpers: [{ role: 'builder', state: 'integrated' }, { role: 'builder', state: 'failed' }, { role: 'runner', state: 'integrated' }],
    diff: { files: 11, additions: 358, deletions: 30 },
  })
  assert.deepEqual(intent, {
    path: 'intent-helpers', delivered: true, wallMinutes: 42.5, processedTokensM: 2.34, allTokensM: 31, costUsd: 7.46, costEstimated: true,
    handOffs: 1, correctionRounds: 2, reviews: 3, firstReviewScore: 68, lastReviewScore: 91, reviewIssues: 5,
    preHandOffs: 2, preHandOffsPassed: 1, helperSteps: 3, helperStepsIntegrated: 2, helperStepsFailed: 1,
    answers: 1, nudges: 0, filesChanged: 11, linesAdded: 358, linesRemoved: 30, stoppedBecause: null,
  })
  // A rail run has no mission around it: the same columns, with what does not apply left empty or zero.
  const rail = summarize({ path: 'implement', delivered: false, startedAt: '2026-12-18T10:00:00.000Z', endedAt: '2026-12-18T10:20:00.000Z', stoppedBecause: 'budget_stop',
    usage: { processedTokens: null, allTokens: 5_000_000, costUsd: 3, costEstimated: true }, handOffs: [{ correctionRounds: 1, reviews: [{ approved: false, score: 70, issues: 2 }] }] })
  assert.deepEqual(Object.keys(rail), Object.keys(intent))
  assert.equal(rail.delivered, false)
  assert.equal(rail.stoppedBecause, 'budget_stop')
  assert.equal(rail.processedTokensM, null)
  assert.equal(rail.helperSteps, 0)
  assert.equal(rail.wallMinutes, 20)
})
