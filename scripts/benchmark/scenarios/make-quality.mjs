#!/usr/bin/env node
// Generates the quality-floor corpus (docs/internals/quality-floor-corpus.md). No network, no provider.
//
//   make-quality.mjs real-suite  --tag q1 [--reps 3] [--suite-seconds 120] [--only rs-amend] > scenarios.json
//   make-quality.mjs faults      --tag f1 [--only flaky-test,red-base]                       > scenarios.json
//   make-quality.mjs faults-soak --tag f1                                                    > soak.json
//   make-quality.mjs fault-list                                  (every fault fixture and what can drive it)
//   make-quality.mjs seeded  --out <dir> [--provider p] [--model m] [--effort e] [--with-key]
//   make-quality.mjs handoff --out <dir> [--suite-seconds 120] [--provider p] [--model m] [--effort e]
//
// `real-suite`, `faults` and `faults-soak` print a scenario file for index.mjs.
// `seeded` writes the seeded-defect corpus under <dir>: repos/<id> (git: main = base,
// candidate = the commit under review), corpus.json (what a reviewer may see),
// and intent-cases/<id>.json (case files for scripts/benchmarks/intent-to-spec.mjs). The
// answer key stays in lib/seeded-defects.mjs, where quality-score.mjs reads it; --with-key
// also writes it to <dir>/answer-key/expected.json (never leave it where a reviewer can
// read it). `handoff` writes the real-suite Intent hand-off case the same way.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { realSuiteScenarios, materializeHandoffCase, DEFAULT_SUITE_SECONDS } from '../lib/real-suite.mjs'
import { faultScenarios, faultSoakFile, FAULT_FIXTURES } from '../lib/fault-fixtures.mjs'
import { SEEDED_CASES, materializeCase, intentCase, expectedKey } from '../lib/seeded-defects.mjs'

const [kind] = process.argv.slice(2)
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback }
const fail = message => { console.error(message); process.exit(2) }
const print = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n')
const only = arg('only') ? arg('only').split(',').map(s => s.trim()).filter(Boolean) : null
const engine = Object.fromEntries(['provider', 'model', 'effort'].filter(name => arg(name)).map(name => [name, arg(name)]))

/** An output directory outside the person's own Specrails data. */
function outDir() {
  if (!arg('out')) fail('--out <dir> is required')
  const dir = path.resolve(arg('out'))
  for (const home of ['.specrails', '.specrails-dev']) {
    const owned = path.join(os.homedir(), home)
    if (dir === owned || dir.startsWith(owned + path.sep)) fail(`Refusing --out ${dir}: it is inside ~/${home}`)
  }
  return dir
}

try {
  if (kind === 'real-suite') {
    print({ defaults: { provider: 'claude', model: 'haiku', timeoutMinutes: 60 }, scenarios: realSuiteScenarios({ tag: arg('tag'), reps: Number(arg('reps', 3)), suiteSeconds: Number(arg('suite-seconds', DEFAULT_SUITE_SECONDS)), only }) })
  } else if (kind === 'faults') {
    print({ defaults: { provider: 'claude', model: 'haiku', timeoutMinutes: 45 }, scenarios: faultScenarios({ tag: arg('tag'), only }) })
  } else if (kind === 'faults-soak') {
    print(faultSoakFile({ tag: arg('tag') }))
  } else if (kind === 'fault-list') {
    for (const f of FAULT_FIXTURES) console.log(`${f.id}\t${f.drive}\t${f.title}${f.needs ? `\n\tneeds: ${f.needs}` : ''}${f.limits ? `\n\tlimits: ${f.limits}` : ''}`)
  } else if (kind === 'seeded') {
    const dir = outDir()
    const cases = SEEDED_CASES.filter(c => !only || only.includes(c.id)).map(c => materializeCase(c, dir))
    fs.writeFileSync(path.join(dir, 'corpus.json'), JSON.stringify({ cases }, null, 2) + '\n')
    fs.mkdirSync(path.join(dir, 'intent-cases'), { recursive: true })
    for (const entry of cases) fs.writeFileSync(path.join(dir, 'intent-cases', `${entry.id}.json`), JSON.stringify(intentCase(entry, engine), null, 2) + '\n')
    if (process.argv.includes('--with-key')) {
      fs.mkdirSync(path.join(dir, 'answer-key'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'answer-key', 'expected.json'), JSON.stringify(expectedKey(), null, 2) + '\n')
    }
    console.log(`${cases.length} cases in ${dir} (${cases.filter(c => expectedKey()[c.id].kind === 'control').length} clean controls)`)
  } else if (kind === 'handoff') {
    const dir = outDir()
    const handoff = materializeHandoffCase(dir, { suiteSeconds: Number(arg('suite-seconds', DEFAULT_SUITE_SECONDS)), engine })
    fs.mkdirSync(path.join(dir, 'intent-cases'), { recursive: true })
    const file = path.join(dir, 'intent-cases', `${handoff.name}.json`)
    fs.writeFileSync(file, JSON.stringify(handoff, null, 2) + '\n')
    console.log(`hand-off case ${file} (suite of about ${handoff.suiteSeconds} s)`)
  } else {
    fail('usage: make-quality.mjs real-suite | faults | faults-soak | fault-list | seeded | handoff (see the header of this file)')
  }
} catch (error) {
  fail(`make-quality: ${error.message}`)
}
