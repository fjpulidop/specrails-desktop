#!/usr/bin/env node
// Direct review of the seeded-defect corpus with any command-line reviewer.
//
//   node scripts/benchmark/review-corpus.mjs --corpus <dir> --reviewer-cmd '<command>' \
//     --provider <label> [--model <label>] [--trials 3] [--only sd-01,sd-02] [--timeout-s 600] --results <file.jsonl>
//
// <dir> is what `scenarios/make-quality.mjs seeded --out <dir>` wrote. The command
// runs once per case and trial in an export of the candidate tree, reads the review
// prompt on standard input and must print one JSON object with a `findings` list.
// It spends whatever the command spends (one model call per case and trial).
// One row per review is appended to --results; score it with quality-score.mjs.
import fs from 'node:fs'
import path from 'node:path'
import { reviewCase } from './lib/review-run.mjs'

const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined }
const corpus = arg('corpus'), command = arg('reviewer-cmd'), provider = arg('provider'), results = arg('results')
if (!corpus || !command || !provider || !results) {
  console.error("usage: review-corpus.mjs --corpus <dir> --reviewer-cmd '<command>' --provider <label> [--model <label>] [--trials 3] [--only ids] [--timeout-s 600] --results <file.jsonl>")
  process.exit(2)
}
const trials = Number(arg('trials') ?? 3)
const timeoutMs = Number(arg('timeout-s') ?? 600) * 1000
if (!Number.isInteger(trials) || trials < 1 || !(timeoutMs > 0)) { console.error('--trials must be a positive integer and --timeout-s a positive number'); process.exit(2) }
const only = arg('only')?.split(',').map(s => s.trim()).filter(Boolean) ?? null
const manifest = JSON.parse(fs.readFileSync(path.join(corpus, 'corpus.json'), 'utf8'))
const cases = manifest.cases.filter(entry => !only || only.includes(entry.id))
if (!cases.length) { console.error('No case to review'); process.exit(2) }
fs.mkdirSync(path.dirname(path.resolve(results)), { recursive: true })
let unscored = 0
for (let trial = 1; trial <= trials; trial++) {
  for (const entry of cases) {
    const row = reviewCase(entry, { command, provider, model: arg('model') ?? null, trial, timeoutMs })
    fs.appendFileSync(results, JSON.stringify(row) + '\n')
    if (row.unscored) unscored++
    console.log(`${new Date().toISOString().slice(11, 19)} trial ${trial} ${entry.id}: ${row.unscored ? `UNSCORED ${row.unscored}` : `${row.findings.length} finding(s), approved ${row.approved}`} (${row.seconds ?? '-'} s)`)
  }
}
console.log(`${cases.length * trials} review(s) written to ${results}${unscored ? `, ${unscored} unscored` : ''}`)
