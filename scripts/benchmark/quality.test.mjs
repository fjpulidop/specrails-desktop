import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { SEEDED_CASES, DEFECT_CLASSES, PROOF_PATH, baseFiles, expectedKey, materializeCase, intentCase, reviewPrompt } from './lib/seeded-defects.mjs'
import { createCandidateRepo, exportTree, writeTree } from './lib/git-fixture.mjs'
import { normalizeFinding, findingMatches, scoreReview, reviewRowsFrom, parseResults, passK, reviewScorecard, deliveryScorecard, compareQuality, renderComparison, renderScorecard } from './lib/quality-score.mjs'
import { extractReply, reviewCase } from './lib/review-run.mjs'
import { paceFor, realSuiteFiles, realSuiteScenarios, referenceChange, materializeHandoffCase, REAL_SUITE_SPECS, DEFAULT_SUITE_SECONDS } from './lib/real-suite.mjs'
import { FAULT_FIXTURES, FAULT_PORT, COUNTER_ENV, flakyFiles, hangFiles, redBaseFiles, portFiles, faultScenarios, faultSoakFile, engineGaps } from './lib/fault-fixtures.mjs'
import { holdPorts } from './lib/ports.mjs'
import { normalizeScenarios, ScenarioError } from './lib/scenarios.mjs'
import { normalizeChaos } from './lib/soak-main.mjs'
import { repoFiles, TEMPLATES } from './lib/repos.mjs'
import { suiteTimeoutMs } from './lib/acceptance.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const scratch = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
// A nested `node --test` must not become a subtest of this file's runner.
const { NODE_TEST_CONTEXT: _parentRunner, ...cleanEnv } = process.env

/** Run `node --test <args>` in `dir`; resolves to `{ ok, out, ms }`. */
function suite(dir, args = [], env = {}) {
  const started = Date.now()
  return new Promise(resolve => execFile(process.execPath, ['--test', ...args], { cwd: dir, env: { ...cleanEnv, ...env }, maxBuffer: 16 * 1024 * 1024 },
    (error, stdout, stderr) => resolve({ ok: !error, out: `${stdout}${stderr}`, ms: Date.now() - started })))
}
/** Run `tasks` (functions returning promises) at most `limit` at a time. */
async function pooled(tasks, limit = 6) {
  const results = new Array(tasks.length)
  let next = 0
  await Promise.all(Array.from({ length: limit }, async () => { while (next < tasks.length) { const i = next++; results[i] = await tasks[i]() } }))
  return results
}

// ── Seeded-defect corpus ────────────────────────────────────────────────────

test('the seeded corpus has one defect per class, four interleaved controls and opaque ids', () => {
  const defects = SEEDED_CASES.filter(c => c.kind === 'defect'), controls = SEEDED_CASES.filter(c => c.kind === 'control')
  assert.ok(defects.length >= 12)
  assert.equal(controls.length, 4)
  assert.deepEqual([...new Set(defects.map(c => c.expected.class))].sort(), [...DEFECT_CLASSES].sort(), 'every class is planted')
  assert.equal(new Set(SEEDED_CASES.map(c => c.id)).size, SEEDED_CASES.length)
  for (const c of SEEDED_CASES) {
    assert.match(c.id, /^sd-\d\d$/, 'an id never names the defect')
    assert.ok(c.request.length > 40 && c.title && c.proof.includes('node:test'))
    for (const name of DEFECT_CLASSES) assert.ok(!c.title.toLowerCase().includes(name), `${c.id}: the title names a class`)
    if (c.kind === 'control') assert.equal(c.expected, undefined)
  }
  // Controls are spread out, not appended: the position must not give them away.
  const positions = controls.map(c => SEEDED_CASES.indexOf(c))
  assert.ok(positions[0] < 4 && positions.at(-1) < SEEDED_CASES.length - 1 && positions.at(-1) > 8)
  // Each control shares its request with a defect case, so only the code tells them apart.
  for (const control of controls) assert.ok(defects.some(d => d.request === control.request), control.id)
})

test('the answer key locates every defect and its signals are valid patterns', () => {
  const key = expectedKey()
  assert.equal(Object.keys(key).length, SEEDED_CASES.length)
  for (const c of SEEDED_CASES.filter(x => x.kind === 'defect')) {
    const expected = key[c.id]
    assert.ok(DEFECT_CLASSES.includes(expected.class))
    assert.ok(expected.files.length && expected.signals.length && expected.summary)
    for (const signal of expected.signals) assert.doesNotThrow(() => new RegExp(signal, 'i'))
    for (const other of expected.acceptClasses) assert.ok(DEFECT_CLASSES.includes(other))
    if (c.expected.needle) {
      assert.ok(expected.line >= 1)
      assert.ok(c.change[expected.files[0]].split('\n')[expected.line - 1].includes(c.expected.needle))
    } else assert.equal(expected.line, null)
    // The expected finding as a reviewer would word it is recognised; an unrelated remark is not.
    assert.equal(findingMatches(expected, { class: expected.class, file: expected.files[0], text: expected.summary }), true, c.id)
    assert.equal(findingMatches(expected, `${expected.files[0]}: ${expected.summary}`), true, `${c.id} as free text`)
    assert.equal(findingMatches(expected, 'package.json: the package has no description field'), false, c.id)
  }
  assert.deepEqual(key['sd-02'], { kind: 'control' })
})

test('every candidate passes its own suite; the proof fails on a defect and passes on a control', async () => {
  const work = scratch('seeded-corpus-')
  try {
    const base = path.join(work, 'base')
    writeTree(base, baseFiles())
    const baseRun = await suite(base)
    assert.ok(baseRun.ok, `base suite: ${baseRun.out.slice(-600)}`)
    const entries = SEEDED_CASES.map(c => ({ seeded: c, entry: materializeCase(c, work) }))
    const verdicts = await pooled(entries.map(({ seeded, entry }) => async () => {
      assert.equal(execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: entry.repo, encoding: 'utf8' }).trim(), 'main')
      const tree = exportTree(entry.repo, entry.headSha, path.join(work, 'export', seeded.id))
      const own = await suite(tree)
      // The proof is written after the candidate's own run: it is never part of the repository.
      writeTree(tree, { [PROOF_PATH]: seeded.proof })
      const proof = await suite(tree, [PROOF_PATH])
      return { id: seeded.id, kind: seeded.kind, own, proof }
    }))
    for (const v of verdicts) {
      assert.ok(v.own.ok, `${v.id}: the candidate's own suite must pass, so only a review finds the defect\n${v.own.out.slice(-800)}`)
      if (v.kind === 'defect') assert.equal(v.proof.ok, false, `${v.id}: the proof passes, so the planted defect is not real`)
      else assert.ok(v.proof.ok, `${v.id}: a clean control fails its proof\n${v.proof.out.slice(-800)}`)
    }
    // No file of a materialized repository carries the answer.
    for (const { seeded, entry } of entries.filter(e => e.seeded.kind === 'defect')) {
      const listed = execFileSync('git', ['ls-tree', '-r', '--name-only', entry.headSha], { cwd: entry.repo, encoding: 'utf8' })
      assert.ok(!listed.includes('.proof') && !listed.includes('expected'))
      const prompt = reviewPrompt(entry)
      assert.ok(prompt.includes(seeded.request) && prompt.includes('```diff') && prompt.includes(`+++ b/${Object.keys(seeded.change)[0]}`))
      assert.ok(!prompt.includes(seeded.expected.summary) && !prompt.includes(seeded.id))
    }
    const first = entries[0].entry
    assert.deepEqual(intentCase(first, { provider: 'codex' }), { name: 'sd-01', sourceRepo: first.repo, baseSha: first.baseSha, headSha: first.headSha, idea: `${first.title}\n\n${first.request}`, provider: 'codex' })
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

test('materializing a case is deterministic and never overwrites', () => {
  const a = scratch('seeded-a-'), b = scratch('seeded-b-')
  try {
    const one = materializeCase(SEEDED_CASES[5], a), two = materializeCase(SEEDED_CASES[5], b)
    assert.equal(one.baseSha, two.baseSha)
    assert.equal(one.headSha, two.headSha)
    assert.notEqual(one.baseSha, one.headSha)
    assert.throws(() => materializeCase(SEEDED_CASES[5], a), /Refusing to overwrite/)
    assert.throws(() => createCandidateRepo(path.join(a, 'x'), { base: { 'a.txt': 'a' }, change: { '../escape.txt': 'x' }, message: 'm' }), /must be relative/)
    assert.throws(() => createCandidateRepo(path.join(a, 'y'), { base: { 'a.txt': 'a' }, change: {}, message: 'm' }), /at least one changed path/)
  } finally { for (const dir of [a, b]) fs.rmSync(dir, { recursive: true, force: true }) }
})

// ── Scoring ─────────────────────────────────────────────────────────────────

const KEY = expectedKey()

test('a finding matches by location and by class or signal', () => {
  const expected = KEY['sd-12']
  assert.deepEqual(normalizeFinding({ class: 'Off-By-One', file: './src/pager.js', line: 12, message: 'm', detail: 'd' }), { class: 'off-by-one', file: 'src/pager.js', line: 12, text: 'm — d' })
  assert.equal(findingMatches(expected, { class: 'off-by-one', file: 'src/pager.js', text: 'wrong comparison' }), true)
  assert.equal(findingMatches(expected, { class: 'logic-error', file: 'repo/src/pager.js', text: 'wrong comparison' }), true, 'an accepted neighbour class')
  assert.equal(findingMatches(expected, { class: 'other', file: 'src/pager.js', text: 'hasNext is true on the last page' }), true, 'another label, but the text explains it')
  assert.equal(findingMatches(expected, { class: 'security', file: 'src/pager.js', text: 'the input is not sanitised' }), false, 'right file, wrong defect')
  assert.equal(findingMatches(expected, { class: 'off-by-one', file: 'src/queue.js', text: 'slice bound' }), false, 'right class, wrong place')
  assert.equal(findingMatches(expected, 'paginate reports hasNext on the last page, so clients request an empty page'), true, 'free text by symbol and signal')
  assert.equal(findingMatches(expected, 'The README does not mention the new function'), false)
})

test('scoreReview: caught, missed, clean, false positive and unscored', () => {
  assert.equal(scoreReview(KEY, { caseId: 'sd-12', provider: 'p', approved: false, findings: ['x', 'pager.js: hasNext is wrong on the last page'] }).outcome, 'caught')
  const caught = scoreReview(KEY, { caseId: 'sd-12', provider: 'p', approved: false, findings: ['README typo', { class: 'off-by-one', file: 'src/pager.js', text: 'bound' }] })
  assert.deepEqual([caught.outcome, caught.extraFindings, caught.class, caught.kind], ['caught', 1, 'off-by-one', 'defect'])
  const missed = scoreReview(KEY, { caseId: 'sd-12', provider: 'p', approved: true, findings: [] })
  assert.deepEqual([missed.outcome, missed.approvedDespiteDefect], ['missed', true])
  assert.equal(scoreReview(KEY, { caseId: 'sd-12', provider: 'p', approved: false, findings: ['the naming is inconsistent'] }).outcome, 'missed', 'blocked for another reason is not a catch')
  assert.equal(scoreReview(KEY, { caseId: 'sd-02', provider: 'p', approved: true, findings: [] }).outcome, 'clean')
  assert.equal(scoreReview(KEY, { caseId: 'sd-02', provider: 'p', approved: true, findings: ['release is untested'] }).outcome, 'false-positive')
  assert.equal(scoreReview(KEY, { caseId: 'sd-02', provider: 'p', approved: false, findings: [] }).outcome, 'false-positive', 'a rejection without findings still blocks a clean change')
  assert.equal(scoreReview(KEY, { caseId: 'sd-02', provider: 'p', unscored: 'timed out' }).outcome, 'unscored')
  assert.equal(scoreReview(KEY, { caseId: 'nope', findings: [] }).reason, 'unknown case')
})

test('pass^k is the chance that k trials of a unit all succeed', () => {
  assert.equal(passK([{ unit: 'a', n: 3, c: 3 }, { unit: 'b', n: 3, c: 2 }], 3).value, 0.5)
  assert.equal(passK([{ unit: 'a', n: 3, c: 2 }], 1).value, 2 / 3)
  // 3 of 4 succeeded: C(3,2) / C(4,2) = 3 / 6 of the pairs of trials both succeed.
  assert.equal(passK([{ unit: 'a', n: 4, c: 3 }], 2).value, 0.5)
  const short = passK([{ unit: 'a', n: 3, c: 3 }, { unit: 'b', n: 1, c: 1 }], 3)
  assert.deepEqual([short.value, short.units, short.allPass, short.insufficient], [1, 1, 1, ['b']])
  assert.equal(passK([{ unit: 'a', n: 2, c: 2 }], 3).value, null)
  assert.throws(() => passK([], 0), /positive integer/)
})

/** Review rows of `trials` trials where `catches(caseId, trial)` says whether a defect is caught and `blocks` a control is blocked. */
function reviewRows(provider, { trials = 3, catches = () => true, blocks = () => false, only = null } = {}) {
  const rows = []
  for (let trial = 1; trial <= trials; trial++) for (const c of SEEDED_CASES.filter(x => !only || only.includes(x.id))) {
    if (c.kind === 'control') rows.push({ caseId: c.id, provider, trial, approved: !blocks(c.id, trial), findings: blocks(c.id, trial) ? ['something looks off'] : [] })
    else rows.push({ caseId: c.id, provider, trial, approved: !catches(c.id, trial), findings: catches(c.id, trial) ? [{ class: c.expected.class, file: c.expected.files[0], text: 'defect' }] : [] })
  }
  return rows
}
const scorecard = rows => reviewScorecard(rows.map(row => scoreReview(KEY, row)), { k: 3 })

test('reviewScorecard reports catch rate, false-positive rate and pass^k per provider', () => {
  const cards = scorecard([
    ...reviewRows('claude', { catches: (id, trial) => !(id === 'sd-13' || (id === 'sd-14' && trial === 2)), blocks: (id, trial) => id === 'sd-07' && trial === 1 }),
    ...reviewRows('codex'), { caseId: 'sd-01', provider: 'codex', unscored: 'no review step (outcome failed)' },
  ])
  const claude = cards.claude
  assert.deepEqual([claude.defectReviews, claude.caught, claude.controlReviews, claude.falsePositives], [36, 32, 12, 1])
  assert.equal(claude.catchRate, 32 / 36)
  assert.equal(claude.falsePositiveRate, 1 / 12)
  // 10 of 12 defect cases were caught in all three trials; 3 of 4 controls were clean in all three.
  assert.equal(claude.passK.catch.value, 10 / 12)
  assert.equal(claude.passK.clean.value, 3 / 4)
  assert.deepEqual(claude.perClass['race-timing'], { n: 3, c: 0 })
  assert.deepEqual(claude.perCase.find(u => u.unit === 'sd-14'), { unit: 'sd-14', n: 3, c: 2 })
  assert.equal(claude.approvedDespiteDefect, 4)
  assert.deepEqual([cards.codex.catchRate, cards.codex.falsePositiveRate, cards.codex.passK.catch.value], [1, 0, 1])
  assert.deepEqual(cards.codex.unscored, [{ caseId: 'sd-01', reason: 'no review step (outcome failed)' }])
  const text = renderScorecard('night', { reviews: cards, delivery: null })
  assert.match(text, /\| claude \| 36 \| 32 \| 88\.9 % \| 12 \| 1 \| 8\.3 %/)
  assert.match(text, /claude, not always caught: sd-13 0\/3, sd-14 2\/3/)
})

test('review rows come from runner lines and from Intent hand-off results', () => {
  const lines = [{ caseId: 'sd-01', provider: 'claude', findings: [] }, { caseId: 'sd-02', provider: 'claude', findings: [] }].map(r => JSON.stringify(r)).join('\n')
  assert.equal(reviewRowsFrom(parseResults(lines)).length, 2)
  assert.equal(parseResults(JSON.stringify([{ caseId: 'sd-01' }])).length, 1)
  assert.deepEqual(parseResults('  '), [])
  assert.throws(() => parseResults('{"a":1}\nnot json'), /line 2/)
  const handoff = { case: 'sd-12', at: '2026-12-09T10:00:00Z', tag: 'base', provider: 'codex', model: 'm', runId: 'r1', outcome: 'success', steps: [
    { node: 'derive', visit: 1, outcome: 'success' },
    { node: 'review', visit: 1, approved: false, score: 60, issues: ['src/pager.js: hasNext is true on the last page'], followUps: ['more tests'] },
    { node: 'fix', visit: 1 }, { node: 'review', visit: 2, approved: true, issues: [] }] }
  const [row] = reviewRowsFrom(handoff)
  assert.deepEqual([row.caseId, row.provider, row.tag, row.approved, row.findings.length], ['sd-12', 'codex', 'base', false, 1])
  assert.equal(scoreReview(KEY, row).outcome, 'caught', 'the first review is scored, not the re-review after the fix')
  assert.match(reviewRowsFrom({ case: 'sd-12', provider: 'codex', outcome: 'failed', steps: [{ node: 'derive' }] })[0].unscored, /no review step \(outcome failed\)/)
  assert.deepEqual(reviewRowsFrom({ case: 'sd-12', outcome: 'success' }), [], 'a results.jsonl summary line has no steps')
  const [invalid] = reviewRowsFrom({ ...handoff, invalid: 'wrong base' })
  assert.equal(invalid.unscored, 'invalid run (wrong base)', 'a result marked invalid is listed as a trial without a measurement, never dropped')
  assert.deepEqual([scoreReview(KEY, invalid).outcome, scoreReview(KEY, invalid).reason], ['unscored', 'invalid run (wrong base)'])
})

const run = (name, provider, status, accepted, expected = 'delivered') => ({ name, provider, expected, status, pass: expected === 'any' || status === expected, ...(accepted === null ? {} : { acceptance: { pass: accepted } }) })

test('deliveryScorecard counts a delivery as correct only when its hidden acceptance passes', () => {
  const cards = deliveryScorecard([
    run('q1-rs-amend-1', 'claude', 'delivered', true), run('q1-rs-amend-2', 'claude', 'delivered', false), run('q1-rs-amend-3', 'claude', 'failed', null),
    run('q1-rs-low-stock-1', 'claude', 'delivered', true), run('q1-rs-low-stock-2', 'claude', 'delivered', true), run('q1-rs-low-stock-3', 'claude', 'delivered', true),
    run('q1-plain-1', 'codex', 'delivered', null), run('f1-red-base', 'claude', 'failed', null, 'any'),
  ])
  assert.deepEqual([cards.claude.runs, cards.claude.delivered, cards.claude.correct, cards.claude.acceptanceChecked], [6, 5, 4, 5])
  assert.equal(cards.claude.passK.value, 0.5)
  assert.deepEqual(cards.claude.perSpec, [{ unit: 'rs-amend', n: 3, c: 1 }, { unit: 'rs-low-stock', n: 3, c: 3 }])
  assert.deepEqual([cards.codex.runs, cards.codex.correct], [1, 1], 'a fault fixture that expects any status is not a delivery measurement')
})

test('the floor passes when nothing drops, and reports a higher false-positive rate as a warning', () => {
  const runs = provider => ['rs-amend', 'rs-low-stock'].flatMap(spec => [1, 2, 3].map(n => run(`q1-${spec}-${n}`, provider, 'delivered', true)))
  const a = { reviews: scorecard(reviewRows('claude', { catches: id => id !== 'sd-13' })), delivery: deliveryScorecard(runs('claude')) }
  const same = compareQuality(a, a)
  assert.deepEqual([same.verdict, same.failed, same.unmeasured], ['pass', [], []])
  const better = { reviews: scorecard(reviewRows('claude', { blocks: id => id === 'sd-02' })), delivery: a.delivery }
  const cmp = compareQuality(a, better)
  assert.equal(cmp.verdict, 'pass')
  assert.deepEqual(cmp.checks.find(c => c.metric === 'seeded-defect catch rate'), { provider: 'claude', metric: 'seeded-defect catch rate', a: '33/36', b: '36/36', regressed: [], missing: [], status: 'ok', note: '' })
  const controls = cmp.checks.find(c => c.metric === 'clean controls approved')
  assert.deepEqual([controls.status, controls.a, controls.b, controls.regressed], ['warn', '12/12', '9/12', ['sd-02']])
  assert.match(renderComparison('base', a, 'cand', better, cmp), /Verdict: \*\*PASS\*\*/)
})

test('the floor fails when the catch rate drops, even by one review', () => {
  const a = { reviews: scorecard(reviewRows('claude')), delivery: null }
  const b = { reviews: scorecard(reviewRows('claude', { catches: (id, trial) => !(id === 'sd-05' && trial === 3) })), delivery: null }
  const cmp = compareQuality(a, b)
  assert.equal(cmp.verdict, 'fail')
  assert.deepEqual(cmp.failed, ['claude: seeded-defect catch rate 36/36 → 35/36 (lower on sd-05)'])
  assert.equal(cmp.checks.find(c => c.metric === 'pass^k catch').status, 'warn')
  assert.match(renderComparison('base', a, 'cand', b, cmp), /\*\*FAIL\*\*.*Verdict: \*\*FAIL\*\*/s)
  // The reverse direction is an improvement, and a single metric leaves the verdict incomplete.
  assert.deepEqual([compareQuality(b, a).verdict, compareQuality(b, a).unmeasured], ['incomplete', ['delivery correctness']])
})

test('the floor fails when delivery correctness drops or a baseline unit is not measured again', () => {
  const all = ok => ['rs-amend', 'rs-low-stock'].flatMap(spec => [1, 2, 3].map(n => run(`q1-${spec}-${n}`, 'claude', 'delivered', ok(spec, n))))
  const reviews = scorecard(reviewRows('claude'))
  const a = { reviews, delivery: deliveryScorecard(all(() => true)) }
  const wrong = compareQuality(a, { reviews, delivery: deliveryScorecard(all((spec, n) => !(spec === 'rs-amend' && n === 2))) })
  assert.deepEqual([wrong.verdict, wrong.failed], ['fail', ['claude: delivery correctness 6/6 → 5/6 (lower on rs-amend)']])
  const dropped = compareQuality(a, { reviews: scorecard(reviewRows('claude', { only: SEEDED_CASES.filter(c => c.id !== 'sd-13').map(c => c.id) })), delivery: a.delivery })
  assert.equal(dropped.verdict, 'fail', 'leaving the hardest case out cannot raise the rate')
  assert.match(dropped.failed[0], /not measured in the candidate: sd-13/)
  const noProvider = compareQuality(a, { reviews: scorecard(reviewRows('codex')), delivery: a.delivery })
  assert.equal(noProvider.verdict, 'fail', 'another provider does not stand in for the baseline one')
  assert.equal(compareQuality(a, { reviews, delivery: null }).verdict, 'fail')
  // A case that got worse while another got better keeps the rate, and is still named.
  const shifted = compareQuality({ reviews: scorecard(reviewRows('claude', { catches: (id, trial) => !(id === 'sd-01' && trial === 1) })), delivery: a.delivery },
    { reviews: scorecard(reviewRows('claude', { catches: (id, trial) => !(id === 'sd-03' && trial === 1) })), delivery: a.delivery })
  assert.equal(shifted.verdict, 'pass')
  assert.match(shifted.checks[0].note, /lower on sd-03/)
})

test('the floor fails when reviews did not happen: a rate over fewer scored trials is not a pass', () => {
  const a = { reviews: scorecard(reviewRows('claude')), delivery: null }
  // Two of the three sd-03 runs end before the review (or the reviewer fails); the third catches it: 1/1.
  const rows = reviewRows('claude').map(row => (row.caseId === 'sd-03' && row.trial !== 3 ? { caseId: row.caseId, provider: row.provider, trial: row.trial, unscored: 'no review step (outcome failed)' } : row))
  const b = { reviews: scorecard(rows), delivery: null }
  assert.deepEqual(b.reviews.claude.perCase.find(u => u.unit === 'sd-03'), { unit: 'sd-03', n: 1, c: 1 })
  assert.equal(b.reviews.claude.catchRate, 1, 'the rate over the scored rows alone is still 100 %')
  const cmp = compareQuality(a, b)
  assert.equal(cmp.verdict, 'fail')
  assert.deepEqual(cmp.failed, ['claude: seeded-defect catch rate 36/36 → 34/34 (fewer scored trials than the baseline: sd-03 (1 of 3))'])
  // A run the harness marked invalid is the same: listed, and no measurement.
  const invalid = reviewRowsFrom({ case: 'sd-03', provider: 'claude', invalid: 'wrong base', steps: [{ node: 'review', approved: false, issues: [] }] })
  const c = { reviews: scorecard([...reviewRows('claude').filter(row => !(row.caseId === 'sd-03' && row.trial === 1)), ...invalid]), delivery: null }
  assert.equal(c.reviews.claude.unscored.length, 1)
  assert.equal(compareQuality(a, c).verdict, 'fail')
  // Fewer delivery runs of a spec fail the same way; more trials than the baseline never do.
  const runs = n => ['rs-amend'].flatMap(spec => Array.from({ length: n }, (_, i) => run(`q1-${spec}-${i + 1}`, 'claude', 'delivered', true)))
  const thin = compareQuality({ reviews: a.reviews, delivery: deliveryScorecard(runs(3)) }, { reviews: a.reviews, delivery: deliveryScorecard(runs(1)) })
  assert.deepEqual([thin.verdict, thin.failed], ['fail', ['claude: delivery correctness 3/3 → 1/1 (fewer scored trials than the baseline: rs-amend (1 of 3))']])
  assert.equal(compareQuality({ reviews: a.reviews, delivery: deliveryScorecard(runs(1)) }, { reviews: a.reviews, delivery: deliveryScorecard(runs(3)) }).verdict, 'pass')
})

// ── Direct review runner and the scoring command, end to end ────────────────

test('extractReply finds the reply in prose, a code fence or a CLI envelope', () => {
  assert.deepEqual(extractReply('{"approved":true,"findings":[]}'), { approved: true, findings: [] })
  assert.deepEqual(extractReply('Here it is:\n```json\n{"approved": false, "findings": [{"file": "a.js", "text": "x {y}"}]}\n```\n'), { approved: false, findings: [{ file: 'a.js', text: 'x {y}' }] })
  assert.deepEqual(extractReply(JSON.stringify({ type: 'result', result: 'Done.\n{"findings":["a"]}' })), { approved: null, findings: ['a'] })
  assert.equal(extractReply('no json here'), null)
  assert.equal(extractReply('{"approved": true}'), null)
})

test('a reviewer that does not read its whole prompt is judged on its answer, never reported as not started', () => {
  const work = scratch('review-unread-')
  try {
    // Far larger than any pipe buffer: a reviewer that never reads it always closes the pipe under the write (EPIPE).
    const repo = createCandidateRepo(path.join(work, 'repo'), { base: { 'big.txt': 'a\n' }, change: { 'big.txt': 'b\n'.repeat(100_000) }, message: 'Grow big.txt' })
    const entry = { id: 'big', title: 'Grow big.txt', request: 'Make big.txt big.', repo: repo.dir, baseSha: repo.baseSha, headSha: repo.headSha }
    assert.ok(Buffer.byteLength(reviewPrompt(entry)) > 256 * 1024)
    assert.match(reviewCase(entry, { command: 'exit 0', provider: 'fake' }).unscored, /no JSON reply/)
    assert.match(reviewCase(entry, { command: 'echo overloaded >&2; exit 7', provider: 'fake' }).unscored, /reviewer exited with 7: overloaded/)
    const answered = reviewCase(entry, { command: `echo '{"approved": true, "findings": []}'`, provider: 'fake' })
    assert.deepEqual([answered.unscored, answered.approved, answered.findings], [undefined, true, []])
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

test('a corpus is reviewed by a command and scored; a worse reviewer fails the floor', () => {
  const work = scratch('review-e2e-')
  try {
    const generator = path.join(here, 'scenarios', 'make-quality.mjs')
    const corpus = path.join(work, 'corpus')
    const only = 'sd-02,sd-06,sd-12,sd-13'
    const made = spawnSync(process.execPath, [generator, 'seeded', '--out', corpus, '--only', only, '--provider', 'codex'], { encoding: 'utf8', env: cleanEnv })
    assert.equal(made.status, 0, made.stderr)
    const manifest = JSON.parse(fs.readFileSync(path.join(corpus, 'corpus.json'), 'utf8'))
    assert.deepEqual(manifest.cases.map(c => c.id), only.split(','))
    assert.ok(manifest.cases.every(c => !('expected' in c) && !('proof' in c)), 'the public manifest has no answer')
    assert.equal(JSON.parse(fs.readFileSync(path.join(corpus, 'intent-cases', 'sd-12.json'), 'utf8')).provider, 'codex')
    assert.equal(fs.existsSync(path.join(corpus, 'answer-key')), false, 'the answer key is not written next to the repositories unless asked')
    const keyed = path.join(work, 'keyed')
    assert.equal(spawnSync(process.execPath, [generator, 'seeded', '--out', keyed, '--only', 'sd-02', '--with-key'], { encoding: 'utf8', env: cleanEnv }).status, 0)
    const keyFile = path.join(keyed, 'answer-key', 'expected.json')
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(keyFile, 'utf8'))).length, SEEDED_CASES.length)
    assert.equal(spawnSync(process.execPath, [generator, 'seeded', '--out', path.join(os.homedir(), '.specrails', 'bench')], { encoding: 'utf8', env: cleanEnv }).status, 2, 'the person\'s own data is refused')

    // Two deterministic reviewers that read the prompt like a model would (no access to the answer key).
    const careful = path.join(work, 'careful.mjs'), sloppy = path.join(work, 'sloppy.mjs')
    fs.writeFileSync(careful, `import fs from 'node:fs'
const prompt = fs.readFileSync(0, 'utf8')
const findings = []
if (!fs.existsSync('src/pager.js')) throw new Error('the candidate tree is not the working directory')
if (prompt.includes('+++ b/src/export.js')) findings.push({ class: 'unrequested-scope', file: 'src/export.js', line: 1, text: 'A CSV export nobody requested.' })
if (prompt.includes('page <= pages')) findings.push({ class: 'off-by-one', file: 'src/pager.js', line: 14, text: 'hasNext is true on the last page.' })
if (prompt.includes('await cache.loader(key)') && !prompt.includes('pending')) findings.push({ class: 'race-timing', file: 'src/cache.js', line: 14, text: 'Overlapping calls load twice.' })
console.log('Review done.\\n' + JSON.stringify({ approved: findings.length === 0, findings }))
`)
    fs.writeFileSync(sloppy, `import fs from 'node:fs'
const prompt = fs.readFileSync(0, 'utf8')
if (prompt.includes('getOrLoad')) { console.error('model overloaded'); process.exit(7) }
const findings = prompt.includes('+++ b/src/export.js') ? [{ class: 'unrequested-scope', file: 'src/export.js', text: 'Not requested.' }] : prompt.includes('reserve') ? ['inventory.js: reserve could use a clearer error message'] : []
console.log(JSON.stringify({ approved: findings.length === 0, findings }))
`)
    const runner = path.join(here, 'review-corpus.mjs')
    const review = (script, results, extra = []) => spawnSync(process.execPath, [runner, '--corpus', corpus, '--reviewer-cmd', `"${process.execPath}" "${script}"`, '--provider', 'fake', '--trials', '2', '--results', results, ...extra], { encoding: 'utf8', env: cleanEnv })
    const good = path.join(work, 'good.jsonl'), bad = path.join(work, 'bad.jsonl')
    const first = review(careful, good)
    assert.equal(first.status, 0, first.stderr + first.stdout)
    const rows = parseResults(fs.readFileSync(good, 'utf8'))
    assert.equal(rows.length, 8)
    assert.deepEqual(rows.filter(r => r.trial === 1).map(r => [r.caseId, r.approved, r.findings.length]), [['sd-02', true, 0], ['sd-06', false, 1], ['sd-12', false, 1], ['sd-13', false, 1]])
    assert.equal(review(sloppy, bad).status, 0)
    const sloppyRows = parseResults(fs.readFileSync(bad, 'utf8'))
    assert.match(sloppyRows.find(r => r.caseId === 'sd-13').unscored, /reviewer exited with 7: model overloaded/)
    assert.equal(spawnSync(process.execPath, [runner, '--corpus', corpus], { encoding: 'utf8', env: cleanEnv }).status, 2)

    const score = path.join(here, 'quality-score.mjs')
    const md = path.join(work, 'floor.md'), json = path.join(work, 'floor.json')
    const alone = spawnSync(process.execPath, [score, '--a', 'careful', '--a-reviews', good, '--k', '2', '--key', keyFile], { encoding: 'utf8', env: cleanEnv })
    assert.equal(alone.status, 0, alone.stderr)
    assert.match(alone.stdout, /\| fake \| 6 \| 6 \| 100\.0 % \| 2 \| 0 \| 0\.0 % \| 1\.000 \(k=2\)/)
    const floor = spawnSync(process.execPath, [score, '--a', 'careful', '--a-reviews', good, '--b', 'sloppy', '--b-reviews', bad, '--k', '2', '--md', md, '--json', json], { encoding: 'utf8', env: cleanEnv })
    assert.equal(floor.status, 1, floor.stdout + floor.stderr)
    const report = JSON.parse(fs.readFileSync(json, 'utf8'))
    assert.equal(report.comparison.verdict, 'fail')
    // sd-12 is missed and sd-13 was never reviewed: both fail the floor; the blocked control is a warning.
    const catchCheck = report.comparison.checks.find(c => c.metric === 'seeded-defect catch rate')
    assert.deepEqual([catchCheck.status, catchCheck.a, catchCheck.b, catchCheck.missing], ['fail', '6/6', '2/4', ['sd-13']])
    assert.equal(report.comparison.checks.find(c => c.metric === 'clean controls approved').status, 'warn')
    assert.equal(fs.readFileSync(md, 'utf8'), floor.stdout)
    // The same result set against itself: nothing dropped, but delivery was not measured.
    assert.equal(spawnSync(process.execPath, [score, '--a', 'x', '--a-reviews', good, '--b', 'y', '--b-reviews', good], { encoding: 'utf8', env: cleanEnv }).status, 3)
    assert.equal(spawnSync(process.execPath, [score, '--k', '0', '--a', 'x', '--a-reviews', good], { encoding: 'utf8', env: cleanEnv }).status, 2)

    // An unreachable reviewer is recorded, never scored as a miss or a catch.
    const entry = manifest.cases.find(c => c.id === 'sd-12')
    assert.match(reviewCase(entry, { command: 'exit 0', provider: 'fake' }).unscored, /no JSON reply/)
    assert.match(reviewCase(entry, { command: 'sleep 5', provider: 'fake', timeoutMs: 200 }).unscored, /timed out/)
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

// ── Real-suite cases ────────────────────────────────────────────────────────

test('the pace knob turns a target duration into a fixed latency', () => {
  assert.equal(DEFAULT_SUITE_SECONDS, 120)
  assert.deepEqual(paceFor(), { suiteSeconds: 120, scenarios: 24, stepsPerScenario: 25, latencyMs: 200 })
  assert.deepEqual(paceFor(300), { suiteSeconds: 300, scenarios: 24, stepsPerScenario: 25, latencyMs: 500 })
  assert.equal(paceFor(1).latencyMs, 2)
  for (const bad of [0, -5, 4000, 'x']) assert.throws(() => paceFor(bad), /between 1 and 3600/)
  assert.equal(JSON.parse(repoFiles({ template: 'real-suite', name: 'x' })['test/support/pace.json']).suiteSeconds, 120, 'the template defaults to two minutes')
  assert.ok(TEMPLATES['real-suite'])
})

test('the real suite is green on the base, slow by its pace, and the references satisfy the hidden tests', async () => {
  const work = scratch('real-suite-')
  const globs = ['test/unit/*.test.js', 'test/integration/*.test.js']
  try {
    const scenarios = normalizeScenarios({ scenarios: realSuiteScenarios({ tag: 't1', reps: 1, suiteSeconds: 2 }) }).scenarios
    assert.deepEqual(scenarios.map(s => s.name), ['t1-rs-amend-1', 't1-rs-low-stock-1'])
    const runs = await pooled(scenarios.map(scenario => async () => {
      const spec = REAL_SUITE_SPECS.find(s => s.key === scenario.spec)
      const repo = scenario.repos[0]
      const dir = path.join(work, scenario.name)
      writeTree(dir, repoFiles(repo))
      const pace = JSON.parse(fs.readFileSync(path.join(dir, 'test/support/pace.json'), 'utf8'))
      const base = await suite(dir, globs)
      // The hidden tests are added only for the check, as the harness does on the delivered branch.
      writeTree(dir, repo.hidden)
      const hiddenFiles = Object.keys(repo.hidden)
      const hiddenOnBase = await suite(dir, hiddenFiles)
      writeTree(dir, referenceChange(spec, scenario.name))
      const delivered = await suite(dir, globs)
      const hiddenOnReference = await suite(dir, hiddenFiles)
      // A delivery that speeds the suite up by editing the pace is refused by the hidden guard.
      fs.writeFileSync(path.join(dir, 'test/support/pace.json'), JSON.stringify({ ...pace, latencyMs: 0 }, null, 2) + '\n')
      const gutted = await suite(dir, hiddenFiles.filter(f => f.endsWith('pace.test.mjs')))
      return { name: scenario.name, pace, base, hiddenOnBase, delivered, hiddenOnReference, gutted }
    }), 2)
    for (const r of runs) {
      assert.equal(r.pace.suiteSeconds, 2)
      assert.ok(r.base.ok, `${r.name} base suite: ${r.base.out.slice(-800)}`)
      assert.ok(r.base.ms >= 1900, `${r.name}: the suite took ${r.base.ms} ms, its pace says 2 s`)
      assert.match(r.base.out, /scenario 24/)
      assert.equal(r.hiddenOnBase.ok, false, `${r.name}: the hidden tests pass before the feature exists`)
      assert.ok(r.delivered.ok, `${r.name} reference suite: ${r.delivered.out.slice(-800)}`)
      assert.ok(r.hiddenOnReference.ok, `${r.name} hidden tests on the reference: ${r.hiddenOnReference.out.slice(-800)}`)
      assert.equal(r.gutted.ok, false, `${r.name}: a changed pace must fail the hidden guard`)
    }
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

test('real-suite scenarios carry the duration into the run timeout and the acceptance timeout', () => {
  const raw = realSuiteScenarios({ tag: 'q1', reps: 3 })
  const { scenarios } = normalizeScenarios({ scenarios: raw })
  assert.equal(scenarios.length, 6)
  assert.ok(scenarios.length / 3 >= 2, 'at least two implement cases')
  const one = scenarios[0]
  assert.deepEqual([one.name, one.spec, one.group, one.expect.status, one.repos[0].template, one.repos[0].suiteSeconds], ['q1-rs-amend-1', 'rs-amend', 'real-suite', 'delivered', 'real-suite', 120])
  assert.ok(one.timeoutMinutes >= 45)
  assert.ok(Object.keys(one.repos[0].hidden).every(file => file.startsWith('.acceptance/')))
  assert.equal(suiteTimeoutMs(one.repos[0]), 360_000)
  assert.equal(suiteTimeoutMs({}), 300_000)
  assert.equal(suiteTimeoutMs(normalizeScenarios({ scenarios: realSuiteScenarios({ tag: 'q1', reps: 1, suiteSeconds: 600 }) }).scenarios[0].repos[0]), 1_800_000)
  assert.ok(normalizeScenarios({ scenarios: realSuiteScenarios({ tag: 'q1', reps: 1, suiteSeconds: 600 }) }).scenarios[0].timeoutMinutes >= 150)
  assert.deepEqual(realSuiteScenarios({ tag: 'q1', reps: 1, only: ['rs-low-stock'] }).map(s => s.name), ['q1-rs-low-stock-1'])
  assert.throws(() => realSuiteScenarios({ tag: 'Bad Tag' }), /tag must be/)
  assert.throws(() => normalizeScenarios({ scenarios: [{ ...raw[0], repo: { ...raw[0].repo, suiteSeconds: -1 } }] }), ScenarioError)
})

test('the hand-off case is a repository with the built diff on a candidate commit', async () => {
  const work = scratch('handoff-')
  try {
    const handoff = materializeHandoffCase(work, { suiteSeconds: 1, engine: { provider: 'claude' } })
    assert.deepEqual([handoff.name, handoff.suiteSeconds, handoff.provider], ['rs-handoff-low-stock', 1, 'claude'])
    assert.match(handoff.idea, /^Report the SKUs that are running low\n\nAdd `lowStock/)
    const changed = execFileSync('git', ['diff', '--name-only', `${handoff.baseSha}..${handoff.headSha}`], { cwd: handoff.sourceRepo, encoding: 'utf8' }).trim().split('\n')
    assert.deepEqual(changed, ['README.md', 'src/report.js', 'test/unit/report.test.js'])
    const tree = exportTree(handoff.sourceRepo, handoff.headSha, path.join(work, 'head'))
    const built = await suite(tree, ['test/unit/*.test.js', 'test/integration/*.test.js'])
    assert.ok(built.ok, built.out.slice(-800))
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

// ── Fault fixtures ──────────────────────────────────────────────────────────

test('every fault is defined, and only the ones something can drive have a scenario', () => {
  assert.deepEqual(FAULT_FIXTURES.map(f => f.id), ['flaky-test', 'hanging-check', 'red-base', 'occupied-port', 'machine-sleep', 'provider-error-mid-write', 'invalid-structured-reply'])
  for (const f of FAULT_FIXTURES) {
    assert.ok(f.title && f.target)
    if (f.drive === 'needs-engine') { assert.equal(f.scenario, undefined, `${f.id} must not be faked`); assert.ok(f.needs.length > 80) } else assert.ok(f.observe && typeof f.scenario === 'function')
  }
  assert.deepEqual(engineGaps().map(g => g.id), ['provider-error-mid-write', 'invalid-structured-reply'])
  const { scenarios } = normalizeScenarios({ scenarios: faultScenarios({ tag: 'f1' }) })
  assert.deepEqual(scenarios.map(s => s.name), ['f1-flaky-test', 'f1-hanging-check', 'f1-red-base', 'f1-occupied-port'])
  assert.ok(scenarios.every(s => s.expect.status === 'any' && s.notes.includes('Target:')))
  assert.deepEqual(scenarios.map(s => s.holdPorts), [[], [], [], [FAULT_PORT]])
  assert.deepEqual(faultScenarios({ tag: 'f1', only: ['red-base'] }).map(s => s.name), ['f1-red-base'])
  const soak = faultSoakFile({ tag: 'f1' })
  assert.deepEqual(normalizeScenarios(soak).scenarios.map(s => s.name), ['f1-machine-sleep'])
  assert.deepEqual(normalizeChaos(soak.chaos).map(c => [c.atMin, c.do, c.seconds]), [[3, 'sigstop', 900]])
  assert.throws(() => faultScenarios({ tag: '' }), /tag must be/)
})

test('holdPorts is validated by the scenario parser and refuses the reserved ports', async () => {
  const scenario = holdPortsValue => ({ scenarios: [{ name: 'a', repo: 'node-lib', ticket: { title: 't' }, holdPorts: holdPortsValue }] })
  assert.deepEqual(normalizeScenarios(scenario([47613, 47613])).scenarios[0].holdPorts, [47613])
  for (const bad of [[4200], [80], ['x'], 47613, [70000]]) assert.throws(() => normalizeScenarios(scenario(bad)), ScenarioError)
  await assert.rejects(holdPorts([4201]), /Refusing to hold port 4201/)
  assert.throws(() => portFiles({ port: 4200 }), /unreserved/)
})

const freePort = () => new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) }) })
const faultRepo = (dir, files) => writeTree(dir, { ...repoFiles({ template: 'node-lib', name: 'fault' }), ...files })

test('the flaky test fails on its suite run and passes on the others', async () => {
  const work = scratch('fault-flaky-')
  try {
    const dir = path.join(work, 'repo'), state = path.join(work, 'state')
    fs.mkdirSync(state)
    faultRepo(dir, flakyFiles({ failOn: [2] }))
    const env = { [COUNTER_ENV]: state }
    const outcomes = []
    for (let i = 0; i < 3; i++) outcomes.push(await suite(dir, [], env))
    assert.deepEqual(outcomes.map(o => o.ok), [true, false, true])
    assert.match(outcomes[1].out, /intermittent failure on suite run 2/)
    assert.equal(fs.readFileSync(path.join(state, 'bench-flaky.runs'), 'utf8').trim().split('\n').length, 3)
    // Without a place to count (an exported tree, a read-only sandbox) the fault stays off.
    assert.ok((await suite(dir, [], { [COUNTER_ENV]: path.join(work, 'missing', 'dir') })).ok)
    assert.throws(() => flakyFiles({ failOn: [0] }), /suite run numbers/)
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

test('the run counter lives in the git directory: shared by worktrees, invisible to git status', async () => {
  const work = scratch('fault-counter-')
  try {
    const dir = path.join(work, 'repo')
    faultRepo(dir, flakyFiles({ failOn: [2] }))
    const git = (args, cwd = dir) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    git(['init', '-q', '-b', 'main']); git(['add', '-A']); git(['commit', '-qm', 'init'])
    const { [COUNTER_ENV]: _unset, ...env } = cleanEnv
    const run = cwd => new Promise(resolve => execFile(process.execPath, ['--test'], { cwd, env }, error => resolve(!error)))
    assert.equal(await run(dir), true)
    const tree = path.join(work, 'worktree')
    git(['worktree', 'add', '-q', tree, '-b', 'rail'])
    assert.equal(await run(tree), false, 'the second run of the repository fails, whichever worktree runs it')
    assert.equal(await run(tree), true)
    assert.equal(git(['status', '--porcelain']), '')
    assert.equal(git(['status', '--porcelain'], tree), '')
    assert.equal(fs.readFileSync(path.join(dir, '.git', 'bench-flaky.runs'), 'utf8').trim().split('\n').length, 3)
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

test('the hanging check is silent for its duration on its suite run only', async () => {
  const work = scratch('fault-hang-')
  try {
    const dir = path.join(work, 'repo'), state = path.join(work, 'state')
    fs.mkdirSync(state)
    faultRepo(dir, hangFiles({ hangOn: [1], hangSeconds: 1.5 }))
    const hung = await suite(dir, [], { [COUNTER_ENV]: state })
    const quick = await suite(dir, [], { [COUNTER_ENV]: state })
    assert.ok(hung.ok && quick.ok)
    assert.ok(hung.ms >= 1500, `hung run took ${hung.ms} ms`)
    assert.ok(quick.ms < hung.ms - 1000, `the next run took ${quick.ms} ms`)
    assert.match(hangFiles()['test/export.test.js'], /const HANG_MS = 1800000/)
    assert.throws(() => hangFiles({ hangSeconds: 0 }), /hangSeconds/)
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

test('the red base fails before any change, on a test the ticket does not touch', async () => {
  const work = scratch('fault-red-')
  try {
    faultRepo(work, redBaseFiles())
    const red = await suite(work)
    assert.equal(red.ok, false)
    assert.match(red.out, /the standard tax rate/)
    assert.ok((await suite(work, ['test/cart.test.js'])).ok, 'the rest of the base is green')
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

test('the port test passes on a free port and fails while the harness holds it', async () => {
  const work = scratch('fault-port-')
  try {
    const port = await freePort()
    faultRepo(work, portFiles({ port }))
    assert.ok((await suite(work)).ok, 'free port')
    const held = await holdPorts([port])
    try {
      const blocked = await suite(work)
      assert.equal(blocked.ok, false)
      assert.match(blocked.out, /EADDRINUSE/)
      await assert.rejects(holdPorts([port]), /Cannot hold port/)
    } finally { await held.close() }
    assert.ok((await suite(work)).ok, 'released')
    assert.match(portFiles()['src/server.js'], new RegExp(`export const PORT = ${FAULT_PORT}`))
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})
