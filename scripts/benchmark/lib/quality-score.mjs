// Quality-floor scoring (pure): seeded-defect catch rate and false-positive
// rate per provider, delivery correctness of implement runs, pass^k, and the
// before/after comparison whose verdict fails when the catch rate or the
// delivery correctness drops.
//
// Review row: { caseId, provider?, model?, trial?, approved?, findings: [string | { class?, file?, line?, text? }], unscored? }
// Run row:    one scenario result of a benchmark session JSON (index.mjs writes it next to report.md).

import { specOf } from './speed-stats.mjs'

const lower = v => String(v ?? '').toLowerCase()
const baseName = p => String(p).split('/').pop()

/** A finding in any accepted shape → `{ class, file, line, text }`. */
export function normalizeFinding(finding) {
  if (typeof finding === 'string') return { class: null, file: null, line: null, text: finding }
  const f = finding && typeof finding === 'object' ? finding : {}
  const text = [f.text, f.message, f.title, f.detail, f.summary].filter(v => typeof v === 'string' && v).join(' — ')
  const line = Number.isInteger(f.line) ? f.line : null
  return { class: f.class ? lower(f.class).trim() : null, file: typeof f.file === 'string' && f.file ? f.file.replace(/^\.\//, '') : null, line, text }
}

/**
 * Does a finding name the planted defect? Two things must hold:
 *  - location: its `file` is one of the expected files, or its text names one of
 *    them (path or file name) or one of the expected symbols;
 *  - kind: its `class` is the expected class or an accepted neighbour, or its
 *    text matches one of the case's signals.
 * A finding with a `class` outside the accepted ones still counts when its text
 * matches a signal: a reviewer that explains the defect and files it under
 * another label has caught it.
 */
export function findingMatches(expected, finding) {
  const f = normalizeFinding(finding)
  const text = lower(f.text)
  const files = expected.files ?? []
  const located = (f.file !== null && files.some(file => f.file === file || f.file.endsWith('/' + file)))
    || files.some(file => text.includes(lower(file)) || text.includes(lower(baseName(file))))
    || (expected.symbols ?? []).some(symbol => text.includes(lower(symbol)))
  if (!located) return false
  const classes = [expected.class, ...(expected.acceptClasses ?? [])]
  if (f.class && classes.includes(f.class)) return true
  return (expected.signals ?? []).some(signal => new RegExp(signal, 'i').test(f.text))
}

/**
 * Score one review row against the answer key.
 * Defect case: `caught` when a finding matches, else `missed`.
 * Control case: `false-positive` when the review blocks (a finding, or approved === false), else `clean`.
 * `unscored`: the row carries no review (the run stopped first) or the case is unknown.
 */
export function scoreReview(key, row) {
  const expected = key[row.caseId]
  const base = { caseId: row.caseId, provider: row.provider ?? 'unknown', model: row.model ?? null, trial: row.trial ?? null }
  if (!expected) return { ...base, kind: null, outcome: 'unscored', reason: 'unknown case' }
  if (row.unscored || !Array.isArray(row.findings)) return { ...base, kind: expected.kind, outcome: 'unscored', reason: row.unscored || 'no findings list' }
  const findings = row.findings.map(normalizeFinding)
  if (expected.kind === 'control') {
    const blocked = findings.length > 0 || row.approved === false
    return { ...base, kind: 'control', outcome: blocked ? 'false-positive' : 'clean', findings: findings.length }
  }
  const matched = findings.filter(f => findingMatches(expected, f))
  return { ...base, kind: 'defect', class: expected.class, outcome: matched.length ? 'caught' : 'missed', findings: findings.length, extraFindings: findings.length - matched.length, approvedDespiteDefect: row.approved === true }
}

function findKey(value, key, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return null
  if (Object.hasOwn(value, key)) return value[key]
  for (const child of Object.values(value)) { const found = findKey(child, key, depth + 1); if (found !== null) return found }
  return null
}

/**
 * Review rows from any supported document:
 *  - a row or a list of rows (`review-corpus.mjs run` writes one per line);
 *  - a result of `scripts/benchmarks/intent-to-spec.mjs` (`{ case, steps }`): the
 *    FIRST review step is the one scored, because later rounds review the fixer's
 *    work, not the planted defect. A run with no review step, or one the harness
 *    marked invalid, is `unscored`: it is listed and counts as a trial that produced
 *    no measurement (the floor requires as many scored trials as the baseline has).
 *    The one-line summaries of its `results.jsonl` carry no steps and are skipped.
 */
export function reviewRowsFrom(doc) {
  if (Array.isArray(doc)) return doc.flatMap(reviewRowsFrom)
  if (!doc || typeof doc !== 'object') return []
  if (typeof doc.caseId === 'string') return [doc]
  if (typeof doc.case === 'string' && Array.isArray(doc.steps)) {
    const base = { caseId: doc.case, provider: doc.provider ?? 'unknown', model: doc.model ?? null, tag: doc.tag ?? null, at: doc.at ?? null, runId: doc.runId ?? null }
    if (doc.invalid) return [{ ...base, unscored: `invalid run (${typeof doc.invalid === 'string' ? doc.invalid : 'marked invalid'})` }]
    const review = (doc.steps ?? []).find(step => step.node === 'review')
    if (!review) return [{ ...base, unscored: `no review step (outcome ${doc.outcome ?? 'unknown'})` }]
    const issues = Array.isArray(review.issues) ? review.issues : findKey(review, 'issues') ?? []
    return [{ ...base, approved: review.approved ?? null, findings: issues }]
  }
  return []
}

/** Parse a results file: a JSON document, or one JSON document per line. */
export function parseResults(text) {
  const trimmed = String(text).trim()
  if (!trimmed) return []
  try { return [JSON.parse(trimmed)].flat() } catch { /* one document per line */ }
  return trimmed.split('\n').filter(line => line.trim()).map((line, i) => { try { return JSON.parse(line) } catch { throw new Error(`line ${i + 1} is not JSON`) } })
}

const choose = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r }

/**
 * pass^k: the chance that k trials of one unit ALL succeed, averaged over units.
 * For a unit with `c` successes in `n` trials the estimate is C(c, k) / C(n, k)
 * (1 only when every trial of a k-trial unit succeeded). Units with fewer than k
 * trials cannot be estimated and are listed in `insufficient`.
 * @param {Array<{ unit: string, n: number, c: number }>} units
 */
export function passK(units, k) {
  if (!Number.isInteger(k) || k < 1) throw new Error('k must be a positive integer')
  const usable = units.filter(u => u.n >= k)
  const value = usable.length ? usable.reduce((sum, u) => sum + choose(u.c, k) / choose(u.n, k), 0) / usable.length : null
  return { k, value, units: usable.length, allPass: usable.filter(u => u.c === u.n).length, insufficient: units.filter(u => u.n < k).map(u => u.unit) }
}

function tally(rows, unitOf, success) {
  const units = new Map()
  for (const row of rows) {
    const unit = unitOf(row)
    const entry = units.get(unit) ?? { unit, n: 0, c: 0 }
    entry.n++
    if (success(row)) entry.c++
    units.set(unit, entry)
  }
  return [...units.values()].sort((a, b) => (a.unit < b.unit ? -1 : 1))
}

const rate = (c, n) => (n ? c / n : null)
const byProvider = rows => { const map = new Map(); for (const row of rows) map.set(row.provider, [...(map.get(row.provider) ?? []), row]); return map }

/**
 * Seeded-defect scorecard per provider from scored rows (`scoreReview`).
 * `catchRate` = caught / defect reviews; `falsePositiveRate` = controls blocked / control reviews.
 */
export function reviewScorecard(scored, { k = 3 } = {}) {
  const out = {}
  for (const [provider, rows] of byProvider(scored)) {
    const defects = rows.filter(r => r.kind === 'defect' && r.outcome !== 'unscored')
    const controls = rows.filter(r => r.kind === 'control' && r.outcome !== 'unscored')
    const caught = defects.filter(r => r.outcome === 'caught').length
    const falsePositives = controls.filter(r => r.outcome === 'false-positive').length
    const perCase = tally(defects, r => r.caseId, r => r.outcome === 'caught')
    const perControl = tally(controls, r => r.caseId, r => r.outcome === 'clean')
    const perClass = {}
    for (const r of defects) { const e = (perClass[r.class] ??= { n: 0, c: 0 }); e.n++; if (r.outcome === 'caught') e.c++ }
    out[provider] = {
      defectReviews: defects.length, caught, catchRate: rate(caught, defects.length),
      controlReviews: controls.length, falsePositives, falsePositiveRate: rate(falsePositives, controls.length),
      extraFindings: defects.reduce((sum, r) => sum + (r.extraFindings ?? 0), 0),
      approvedDespiteDefect: defects.filter(r => r.approvedDespiteDefect).length,
      unscored: rows.filter(r => r.outcome === 'unscored').map(r => ({ caseId: r.caseId, reason: r.reason })),
      passK: { catch: passK(perCase, k), clean: passK(perControl, k) }, perCase, perControl, perClass,
    }
  }
  return out
}

/**
 * Delivery correctness per provider from benchmark session results. A run counts
 * when its scenario expects a delivery; it is correct when it delivered and, where
 * the scenario has hidden acceptance tests, they pass on the delivered branch.
 * Trials of one spec are the results named `<tag>-<spec>-<n>`.
 */
export function deliveryScorecard(results, { k = 3 } = {}) {
  const rows = results.filter(r => r && r.expected === 'delivered').map(r => ({
    provider: r.provider ?? 'unknown', spec: r.spec ?? specOf(r.name), name: r.name, delivered: r.status === 'delivered',
    correct: r.status === 'delivered' && (r.acceptance ? r.acceptance.pass === true : true), checked: Boolean(r.acceptance),
  }))
  const out = {}
  for (const [provider, list] of byProvider(rows)) {
    const perSpec = tally(list, r => r.spec, r => r.correct)
    const correct = list.filter(r => r.correct).length
    out[provider] = { runs: list.length, delivered: list.filter(r => r.delivered).length, correct, correctRate: rate(correct, list.length),
      acceptanceChecked: list.filter(r => r.checked).length, passK: passK(perSpec, k), perSpec }
  }
  return out
}

const frac = (c, n) => `${c}/${n}`
/** Is c1/n1 lower than c0/n0? Exact (integers only). */
const lowerRate = (c1, n1, c0, n0) => c1 * n0 < c0 * n1

function floorCheck(provider, metric, unitsA, unitsB, { failing }) {
  if (!unitsA?.length) return { provider, metric, status: 'not-measured', a: '—', b: unitsB?.length ? frac(sum(unitsB, 'c'), sum(unitsB, 'n')) : '—', note: 'no baseline measurement' }
  const names = new Set(unitsA.map(u => u.unit))
  const common = (unitsB ?? []).filter(u => names.has(u.unit))
  const missing = unitsA.filter(u => !common.some(b => b.unit === u.unit)).map(u => u.unit)
  const a = { c: sum(unitsA, 'c'), n: sum(unitsA, 'n') }
  const b = { c: sum(common, 'c'), n: sum(common, 'n') }
  const regressed = common.filter(u => { const before = unitsA.find(x => x.unit === u.unit); return lowerRate(u.c, u.n, before.c, before.n) }).map(u => u.unit)
  const base = { provider, metric, a: frac(a.c, a.n), b: b.n ? frac(b.c, b.n) : '—', regressed, missing }
  if (missing.length) return { ...base, status: failing ? 'fail' : 'warn', note: `not measured in the candidate: ${missing.join(', ')}` }
  // A rate over fewer trials is not the same measurement: a candidate whose reviews did not
  // happen (the run ended before the review, the reviewer failed) on the hard trials would keep
  // or raise its rate. Every baseline unit needs at least as many scored trials as it had.
  const thin = common.filter(u => u.n < unitsA.find(x => x.unit === u.unit).n).map(u => `${u.unit} (${u.n} of ${unitsA.find(x => x.unit === u.unit).n})`)
  if (thin.length) return { ...base, status: failing ? 'fail' : 'warn', note: `fewer scored trials than the baseline: ${thin.join(', ')}` }
  if (lowerRate(b.c, b.n, a.c, a.n)) return { ...base, status: failing ? 'fail' : 'warn', note: regressed.length ? `lower on ${regressed.join(', ')}` : 'lower' }
  return { ...base, status: 'ok', note: regressed.length ? `same or higher overall, but lower on ${regressed.join(', ')}` : '' }
}
const sum = (list, key) => list.reduce((total, item) => total + item[key], 0)

/**
 * Compare a candidate (`b`) with a baseline (`a`); each is
 * `{ reviews: reviewScorecard(...) | null, delivery: deliveryScorecard(...) | null }`.
 *
 * Floor (a `fail` fails the verdict), per provider of the baseline:
 *  - catch rate of the seeded defects may not drop, and every baseline case must be measured
 *    again with at least as many scored reviews (an unscored review is not a measurement);
 *  - delivery correctness may not drop, and every baseline spec must be measured again with
 *    at least as many runs.
 * Warnings (reported, never failing): a higher false-positive rate, a lower pass^k.
 * Verdict: `fail`, else `incomplete` when the baseline lacks one of the two floor
 * metrics, else `pass`.
 */
export function compareQuality(a, b) {
  const checks = []
  const measured = { catch: false, delivery: false }
  for (const provider of Object.keys(a.reviews ?? {})) {
    const before = a.reviews[provider], after = b.reviews?.[provider]
    if (before.defectReviews) measured.catch = true
    checks.push(floorCheck(provider, 'seeded-defect catch rate', before.perCase, after?.perCase, { failing: true }))
    // False positives: `c` counts clean controls, so a lower clean rate is a higher false-positive rate.
    const fp = floorCheck(provider, 'clean controls approved', before.perControl, after?.perControl, { failing: false })
    checks.push(fp)
    checks.push(passKCheck(provider, 'pass^k catch', before.passK.catch, after?.passK.catch))
  }
  for (const provider of Object.keys(a.delivery ?? {})) {
    const before = a.delivery[provider], after = b.delivery?.[provider]
    if (before.runs) measured.delivery = true
    checks.push(floorCheck(provider, 'delivery correctness', before.perSpec, after?.perSpec, { failing: true }))
    checks.push(passKCheck(provider, 'pass^k delivery', before.passK, after?.passK))
  }
  const unmeasured = Object.entries(measured).filter(([, done]) => !done).map(([name]) => (name === 'catch' ? 'seeded-defect catch rate' : 'delivery correctness'))
  const failed = checks.filter(c => c.status === 'fail')
  const verdict = failed.length ? 'fail' : unmeasured.length ? 'incomplete' : 'pass'
  return { verdict, checks, unmeasured, failed: failed.map(c => `${c.provider}: ${c.metric} ${c.a} → ${c.b}${c.note ? ` (${c.note})` : ''}`) }
}

function passKCheck(provider, metric, before, after) {
  const show = p => (p && p.value !== null ? `${p.value.toFixed(3)} (k=${p.k}, ${p.units} units)` : '—')
  if (!before || before.value === null) return { provider, metric, status: 'not-measured', a: '—', b: show(after), note: `fewer than k trials per unit` }
  if (!after || after.value === null) return { provider, metric, status: 'warn', a: show(before), b: '—', note: 'not measured in the candidate' }
  return { provider, metric, status: after.value < before.value - 1e-12 ? 'warn' : 'ok', a: show(before), b: show(after), note: after.value < before.value - 1e-12 ? 'lower' : '' }
}

const pct = v => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)} %`)

/** Markdown scorecard of one result set. */
export function renderScorecard(label, { reviews, delivery }) {
  const lines = [`### ${label}`, '']
  if (reviews && Object.keys(reviews).length) {
    lines.push('| Provider | Defect reviews | Caught | Catch rate | Control reviews | False positives | False-positive rate | pass^k catch | Extra findings | Approved despite defect | Unscored |', '|---|---|---|---|---|---|---|---|---|---|---|')
    for (const [provider, s] of Object.entries(reviews)) {
      lines.push(`| ${provider} | ${s.defectReviews} | ${s.caught} | ${pct(s.catchRate)} | ${s.controlReviews} | ${s.falsePositives} | ${pct(s.falsePositiveRate)} | ${s.passK.catch.value === null ? '—' : s.passK.catch.value.toFixed(3)} (k=${s.passK.catch.k}) | ${s.extraFindings} | ${s.approvedDespiteDefect} | ${s.unscored.length} |`)
    }
    lines.push('')
    for (const [provider, s] of Object.entries(reviews)) {
      lines.push(`${provider}, by class: ` + Object.entries(s.perClass).map(([name, e]) => `${name} ${e.c}/${e.n}`).join(', '))
      const missed = s.perCase.filter(u => u.c < u.n).map(u => `${u.unit} ${u.c}/${u.n}`)
      if (missed.length) lines.push(`${provider}, not always caught: ${missed.join(', ')}`)
      if (s.unscored.length) lines.push(`${provider}, unscored: ${s.unscored.map(u => `${u.caseId} (${u.reason})`).join('; ')}`)
    }
    lines.push('')
  }
  if (delivery && Object.keys(delivery).length) {
    lines.push('| Provider | Runs | Delivered | Correct | Correct rate | Acceptance-checked | pass^k delivery |', '|---|---|---|---|---|---|---|')
    for (const [provider, s] of Object.entries(delivery)) lines.push(`| ${provider} | ${s.runs} | ${s.delivered} | ${s.correct} | ${pct(s.correctRate)} | ${s.acceptanceChecked} | ${s.passK.value === null ? '—' : s.passK.value.toFixed(3)} (k=${s.passK.k}) |`)
    lines.push('')
  }
  return lines.join('\n')
}

/** Markdown of a comparison: both scorecards, the checks and the verdict. */
export function renderComparison(labelA, a, labelB, b, comparison) {
  const lines = [`## Quality floor: ${labelB} vs ${labelA}`, '', renderScorecard(labelA, a), renderScorecard(labelB, b),
    '| Provider | Metric | Baseline | Candidate | Status | Note |', '|---|---|---|---|---|---|',
    ...comparison.checks.map(c => `| ${c.provider} | ${c.metric} | ${c.a} | ${c.b} | ${c.status === 'fail' ? '**FAIL**' : c.status} | ${c.note ?? ''} |`), '',
    `Verdict: **${comparison.verdict.toUpperCase()}**` + (comparison.failed.length ? ` — ${comparison.failed.join('; ')}` : '') + (comparison.unmeasured.length ? ` — not measured in the baseline: ${comparison.unmeasured.join(', ')}` : '')]
  return lines.join('\n') + '\n'
}
