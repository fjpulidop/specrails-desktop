import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { greenRunFor, isReleaseCommit, reusableRun, reusableTrees } from './reuse-green-ci.mjs'

const repository = 'fjpulidop/specrails-desktop'
const tree = 'a'.repeat(40), other = 'b'.repeat(40)
const run = (extra = {}) => ({ id: 1, event: 'push', status: 'completed', conclusion: 'success', head_branch: 'staging',
  repository: { full_name: repository }, head_repository: { full_name: repository }, head_commit: { tree_id: tree }, ...extra })
const workflowRef = `${repository}/.github/workflows/ci.yml@refs/heads/main`
const push = { eventName: 'push', workflowRef, repository, trees: [tree] }
const read = name => fs.readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const ci = read('ci')

test('reuses only a green push run of this repository with exactly the same files', () => {
  assert.equal(greenRunFor([run({ conclusion: 'failure' }), run({ id: 7 })], { repository, trees: [tree] }).id, 7)
  assert.equal(greenRunFor([run({ id: 8, head_commit: { tree_id: other } })], { repository, trees: [tree, other] }).id, 8)
  for (const wrong of [{ head_commit: { tree_id: other } }, { head_commit: null }, { conclusion: 'cancelled' }, { conclusion: 'skipped' }, { status: 'in_progress', conclusion: null },
    { event: 'pull_request' }, { head_repository: { full_name: 'other/fork' } }, { repository: { full_name: 'other/repo' } }]) {
    assert.equal(greenRunFor([run(wrong)], { repository, trees: [tree] }), null, JSON.stringify(wrong))
  }
})

test('only a push looks for a result, and only of its own workflow', async () => {
  const routes = []
  const request = async route => { routes.push(route); return { workflow_runs: [run()] } }
  assert.equal((await reusableRun({ ...push, request })).id, 1)
  await reusableRun({ ...push, workflowRef: workflowRef.replace('ci.yml', 'windows-parity.yml'), request })
  assert.match(routes[0], /workflows\/ci\.yml\/runs\?event=push/)
  assert.match(routes[1], /workflows\/windows-parity\.yml\/runs/)
  const never = async () => { throw new Error('must not ask') }
  for (const eventName of ['merge_group', 'workflow_dispatch', 'pull_request']) assert.equal(await reusableRun({ ...push, eventName, request: never }), null)
  await assert.rejects(reusableRun({ ...push, workflowRef: '', request: never }), /Unknown workflow/)
})

test('a failed lookup runs everything', async () => {
  await assert.rejects(reusableRun({ ...push, request: async () => { throw new Error('HTTP 503') } }))
  await assert.rejects(reusableRun({ ...push, request: async () => ({}) }))
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./reuse-green-ci.mjs', import.meta.url))], {
    encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GITHUB_EVENT_NAME: 'push', GITHUB_WORKFLOW_REF: workflowRef, GITHUB_REPOSITORY: repository },
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /running everything/)
})

const packageJson = (version, dependencies = { a: '1.0.0' }) => JSON.stringify({ name: 'x', version, dependencies })
const lock = (version, a = '1.0.0') => JSON.stringify({ name: 'x', version, packages: { '': { version, dependencies: { a: '1.0.0' } }, 'node_modules/a': { version: a } } })
const release = version => ({ 'package.json': packageJson(version), 'package-lock.json': lock(version), 'CHANGELOG.md': `# ${version}`, '.release-please-manifest.json': `{".":"${version}"}` })

test('a release commit changes the version and the changelog, and nothing else', () => {
  const before = release('1.0.0'), after = release('1.1.0')
  const check = (files, changed = after) => isReleaseCommit(files, file => before[file], file => changed[file])
  assert(check(Object.keys(after)))
  assert(!check([]))
  assert(!check([...Object.keys(after), 'server/index.ts']))
  assert(!check(Object.keys(after), { ...after, 'package.json': packageJson('1.1.0', { a: '2.0.0' }) }))
  assert(!check(Object.keys(after), { ...after, 'package-lock.json': lock('1.1.0', '2.0.0') }))
})

test('a release commit also stands on its parent, any other commit only on itself', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'reuse green '))
  try {
    const git = (...args) => {
      const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
      assert.equal(result.status, 0, result.stderr)
      return result.stdout.trim()
    }
    const commit = files => {
      for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, file), text)
      git('add', '-A'); git('commit', '-q', '-m', 'x')
      return git('rev-parse', 'HEAD^{tree}')
    }
    git('init', '-q')
    const first = commit({ ...release('1.0.0'), 'app.js': '1' })
    assert.deepEqual(reusableTrees(cwd), [first])
    const second = commit(release('1.1.0'))
    assert.deepEqual(reusableTrees(cwd), [second, first])
    const third = commit({ ...release('1.2.0'), 'app.js': '2' })
    assert.deepEqual(reusableTrees(cwd), [third])
  } finally { fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }) }
})

test('every workflow that reuses a result looks for it the same way', () => {
  for (const name of ['ci', 'windows-parity', 'mcp-eval']) {
    const text = read(name)
    assert.match(text, /run: node scripts\/reuse-green-ci\.mjs/, name)
    assert.match(text, /fetch-depth: 2/, name)
    assert.match(text, /if: needs\.reuse\.outputs\.green != 'true'/, name)
    assert.doesNotMatch(text, /^  pull_request:/m, name)
  }
})

test('CI skips exactly the jobs its gate lets be skipped', () => {
  const jobs = ci.slice(ci.indexOf('\njobs:\n')).split(/\n(?=  [\w-]+:\n)/)
  const name = job => /^  ([\w-]+):/.exec(job)?.[1]
  const skipped = jobs.filter(job => job.includes("if: needs.reuse.outputs.green != 'true'")).map(name).sort()
  const gate = jobs.find(job => name(job) === 'test')
  const allowed = JSON.parse(/SKIPPABLE: '(\[.*\])'/.exec(gate)[1])
  // The coverage gates stand for the shards, which they need.
  assert.deepEqual(skipped.map(job => job === 'coverage-shards' ? ['client-coverage', 'server-coverage'] : job).flat().sort(), allowed.sort())
  for (const always of ['reuse', 'quality', 'workflow-lint', 'secret-scan']) assert(!allowed.includes(always), always)
})

test('the gate accepts a skipped job only when its result is reused, and never a failed one', () => {
  const gate = ci.slice(ci.indexOf('\n  test:\n'))
  const script = /node -e '(.+)'/.exec(gate)[1]
  const SKIPPABLE = /SKIPPABLE: '(\[.*\])'/.exec(gate)[1]
  const passes = (green, results) => spawnSync(process.execPath, ['-e', script], { env: { SystemRoot: process.env.SystemRoot, SKIPPABLE,
    CI_GATE_RESULTS: JSON.stringify({ reuse: { result: 'success', outputs: { green } }, quality: { result: 'success' }, 'native-macos': { result: 'success' }, ...results }) } }).status === 0
  const job = result => ({ 'native-macos': { result } })
  assert(passes('false', {}))
  assert(passes('true', job('skipped')))
  for (const result of ['failure', 'cancelled']) assert(!passes('true', job(result)), result)
  assert(!passes('false', job('skipped')))
  assert(!passes('true', { quality: { result: 'skipped' } }))
  assert(!passes('true', { reuse: { result: 'failure', outputs: {} }, ...job('skipped') }))
  assert(!passes(undefined, job('skipped')))
})
