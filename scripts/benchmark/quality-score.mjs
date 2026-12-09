#!/usr/bin/env node
// Quality-floor scorecard and before/after verdict.
//
//   node scripts/benchmark/quality-score.mjs \
//     --a <label> [--a-reviews <files or dirs>] [--a-runs <session.json,…>] [--a-tag <variant>] \
//    [--b <label> [--b-reviews …] [--b-runs …] [--b-tag <variant>]] \
//    [--key <expected.json>] [--k 3] [--md <out.md>] [--json <out.json>]
//
// Reviews: rows of review-corpus.mjs (JSON lines), or results of
// scripts/benchmarks/intent-to-spec.mjs (a result file, or its results directory;
// --a-tag / --b-tag keep the runs of one variant). Runs: the session JSON that
// index.mjs writes next to its report. With --a only it prints the scorecard.
// With --b it compares and exits 1 when the floor fails (the catch rate or the
// delivery correctness dropped, or a baseline case was not measured again),
// 3 when the baseline lacks one of the two floor metrics, 0 otherwise.
import fs from 'node:fs'
import path from 'node:path'
import { expectedKey } from './lib/seeded-defects.mjs'
import { parseResults, reviewRowsFrom, scoreReview, reviewScorecard, deliveryScorecard, compareQuality, renderScorecard, renderComparison } from './lib/quality-score.mjs'

const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined }
const usage = () => { console.error('usage: quality-score.mjs --a <label> [--a-reviews <paths>] [--a-runs <files>] [--a-tag <variant>] [--b <label> …] [--key <expected.json>] [--k 3] [--md <file>] [--json <file>]'); process.exit(2) }
const k = Number(arg('k') ?? 3)
if (!arg('a') || !Number.isInteger(k) || k < 1) usage()
const key = arg('key') ? JSON.parse(fs.readFileSync(arg('key'), 'utf8')) : expectedKey()

function documents(paths) {
  const out = []
  for (const p of String(paths ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
    // A results directory: every per-run JSON file (its results.jsonl has no review steps).
    const files = fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter(f => f.endsWith('.json')).sort().map(f => path.join(p, f)) : [p]
    for (const file of files) out.push(...parseResults(fs.readFileSync(file, 'utf8')))
  }
  return out
}

function load(side) {
  const label = arg(side)
  if (!label) return null
  const tag = arg(`${side}-tag`)
  const rows = reviewRowsFrom(documents(arg(`${side}-reviews`))).filter(row => Object.hasOwn(key, row.caseId) && (tag === undefined || row.tag === tag))
  const sessions = documents(arg(`${side}-runs`))
  const results = sessions.flatMap(session => session.results ?? [])
  if (!rows.length && !results.length) { console.error(`--${side}: no review row of the corpus and no run result found`); process.exit(2) }
  return { label, set: { reviews: rows.length ? reviewScorecard(rows.map(row => scoreReview(key, row)), { k }) : null, delivery: results.length ? deliveryScorecard(results, { k }) : null } }
}

const a = load('a'), b = load('b')
const comparison = b ? compareQuality(a.set, b.set) : null
const text = b ? renderComparison(a.label, a.set, b.label, b.set, comparison) : `## Quality scorecard\n\n${renderScorecard(a.label, a.set)}`
if (arg('md')) fs.writeFileSync(arg('md'), text)
if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify({ k, a: { label: a.label, ...a.set }, ...(b ? { b: { label: b.label, ...b.set }, comparison } : {}) }, null, 2) + '\n')
process.stdout.write(text)
if (comparison) process.exitCode = comparison.verdict === 'fail' ? 1 : comparison.verdict === 'incomplete' ? 3 : 0
