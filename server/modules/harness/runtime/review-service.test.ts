import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { acceptCriteria, amend, applyReaderPass, registerProof, saveSpec, startBuilding } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, type SpecModelCall } from '../../specs/runtime/spec-records'
import { getAdapter } from '../../../providers'
import type { ProjectionOp, ProjectionSink, PumpListener } from '../../agent-sessions'
import type { AgentSessionHost } from './agent-run'
import type { BuildEnv } from './build-service'
import { HarnessFailure } from './harness-failure'
import { presentIntent } from './intent-service'
import { baseMovedSinceReview, criteriaSinceReview, isUntold, leftByReadAhead, readAheadTold, reviewAhead, reviewBeside, reviewSpec, type ReviewDeps } from './review-service'
import { storeVerification, writeSpecWorkspace } from './spec-workspace'
import type { VerificationResult } from '../domain/verification'
import { PAGE_DRIVER_SOURCE } from '../../browser/tool/page-driver.generated'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, repo: string, env: BuildEnv
let prompts: Array<{ system: string; prompt: string; policy: unknown; sessionId: string; cwd: string }>
let answers: Array<string | { error: string }>
const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
const write = (file: string, content: string): void => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), content) }

/** The sessions that were ever opened: like Core, it never opens one of them again, closed or not. */
let used: Set<string>
/** A session host whose agent answers each prompt with the next entry of `answers`. */
function host(): AgentSessionHost {
  let listener: PumpListener | undefined, sink: ProjectionSink | undefined
  return {
    acquire: vi.fn(async () => ({ initialize: { drivers: [{ id: 'claude', displayName: 'Claude', capabilities: { toolFiltering: true } }, { id: 'codex', displayName: 'Codex', capabilities: { toolFiltering: false } }, { id: 'kimi', displayName: 'Kimi', capabilities: { toolFiltering: false } }] as never },
      onEvent: () => () => {}, onLagged: () => () => {}, onClose: () => () => {}, close: async () => {},
      request: async (method: string, params: Record<string, unknown> = {}) => {
        if (method === 'session.open') {
          const name = String(params.sessionId)
          if (used.has(name)) throw new Error(`Session ${name} already exists; use resume`)
          used.add(name)
          prompts.push({ system: String(params.systemPrompt), prompt: '', policy: params.policy, sessionId: String(params.sessionId), cwd: String(params.cwd) })
        }
        if (method === 'session.send') {
          prompts.at(-1)!.prompt = String((params.input as { text: string }).text)
          const answer = answers.shift() ?? '{"summary":"Fine.","findings":[]}', said = typeof answer === 'string' ? { status: 'completed', text: answer, error: null } : { status: 'failed', text: '', ...answer }
          setTimeout(() => { const ops = [{ kind: 'turn.closed', turnId: 't', origin: 'user', ...said, failure: null, usage: { costUsd: 0.1 }, context: { usedTokens: 1200, windowTokens: 200_000, model: null } } as unknown as ProjectionOp]; sink!.apply('s', 1, ops); listener!('s', ops, {} as never) }, 2)
        }
        return {} as never
      } })),
    track: vi.fn(async (_scope, _id, givenSink, givenListener) => { sink = givenSink; listener = givenListener }),
    untrack: vi.fn(),
  }
}
/** A diff of a given size: alone, with the functions it touches, and with the short files whole. */
const sized = (plain: number, functions: number, files: number): ReviewDeps['diff'] => (_path, _base, _tree, around) => around ? `${around.toUpperCase()} ${'x'.repeat(around === 'files' ? files : functions)}` : `PLAIN ${'x'.repeat(plain)}`
const deps = (over: Partial<ReviewDeps> = {}): ReviewDeps => ({ host: host(), scope: 'proj', reviewer: { driver: 'claude', model: 'opus', effort: 'high' }, ...over })

function building(): number {
  const id = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Export', problem: 'P', outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => registerProof(startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at), 'alone', at), { criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'npm', args: ['test'] } }, at))
  writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: git('rev-parse', 'HEAD').trim(), branch: 'spec/1' }], createdAt: '2026-12-18T10:00:00.000Z' })
  return id
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review-service-')))
  repo = path.join(root, 'checkout')
  write('src/list.ts', 'export const list = 1\n'); write('src/list.test.ts', '// old test\n')
  execFileSync('git', ['init', '-q', repo]); git('add', '-A'); git('commit', '-q', '-m', 'base')
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  let content = 0
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn(async () => `hash-${fs.readdirSync(path.join(repo, 'src')).length}-${content++ > 99 ? 'x' : fs.statSync(path.join(repo, 'src')).mtimeMs}`) } }
  prompts = []; used = new Set(); answers = []
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('reviewing a Spec’s work', () => {
  it('hands the work to a read-only agent of its own, with the Spec and the diff in its first message, and writes its findings into the Spec', async () => {
    const id = building()
    write('src/export.ts', 'export const exportCsv = () => 1\n'); write('src/list.test.ts', '// weakened\n')
    answers = ['{"summary":"The proof does not show the criterion.","findings":[{"blocking":true,"about":"proof","ref":"C1","text":"The test never clicks the button.","file":"src/list.test.ts","line":1},{"blocking":false,"about":"defect","text":"A typo in a comment."}]}']
    const outcome = await reviewSpec(env, id, deps())
    expect(outcome.round).toMatchObject({ round: 1, kind: 'full', approved: false, reviewer: 'claude/opus' })
    expect(outcome.change.record.findings.map(finding => [finding.id, finding.blocking, finding.state])).toEqual([['R1', true, 'open'], ['R2', false, 'open']])
    const sent = prompts[0]!
    expect(sent).toMatchObject({ sessionId: expect.stringMatching(new RegExp(`^review:${id}:1:`)), cwd: repo, policy: { subagents: 'disabled', permissions: 'bypass', tools: { mode: 'read-only' } } })
    expect(sent.system).toContain('This is the full review.')
    expect(sent.prompt).toContain('- C1: There is an Export button.')
    expect(sent.prompt).toContain('Changed files:\n- src/export.ts (added)\n- src/list.test.ts')
    expect(sent.prompt).toContain('Tests that existed before and were modified or removed:\n- src/list.test.ts')
    const diffFile = path.join(env.projectHome, 'specs', String(id), 'reviews', '1', 'app.diff')
    expect(sent.prompt).toContain(`The whole diff is in the file ${diffFile}, and below, with every line of the short files it changes: there is no need to open them.`)
    expect(sent.prompt).toMatch(/<diff repository="app">[\s\S]*\+export const exportCsv = \(\) => 1[\s\S]*<\/diff>/)
    expect(fs.readFileSync(diffFile, 'utf8')).toContain('+export const exportCsv = () => 1')
    // The review left nothing in the checkout.
    expect(git('status', '--porcelain').trim().split('\n').map(line => line.trim()).sort()).toEqual(['?? src/export.ts', 'M src/list.test.ts'])
  })

  it('puts in the message the short files that changed whole, each function that changed in a long one, only the change when that is too much, and the file when the change itself is long', async () => {
    const body = (last: string, before = ''): string => `${before}export function total(rows: number[]): number {\n${Array.from({ length: 30 }, (_, line) => `  // step ${line}\n`).join('')}  return ${last}\n}\n`
    const others = `export function other(): number {\n${'  // something else\n'.repeat(800)}  return 1\n}\n\n`
    write('src/total.ts', body('0', 'export const VAT = 21\n\n')); write('src/long.ts', body('0', others)); write('src/it is.ts', 'export const [is] = [1]\n'); git('add', '-A'); git('commit', '-q', '-m', 'total')
    const id = building()
    write('src/total.ts', body('rows.length', 'export const VAT = 21\n\n')); write('src/long.ts', body('rows.length', others)); fs.rmSync(path.join(repo, 'src/it is.ts'))
    const read = async (diff?: ReviewDeps['diff']): Promise<string> => { await reviewSpec(env, id, deps(diff ? { diff } : {}), { full: true }); return prompts.at(-1)!.prompt }
    const sent = await read(), diffOf = (file: string): string => sent.split('diff --git a/').find(part => part.startsWith(`${file} `))!
    expect(sent).toContain('and below, with every line of the short files it changes: there is no need to open them.')
    // What is far from the change, and the first line of the function, thirty lines above it.
    for (const line of [' export const VAT = 21', '   // step 0', '+  return rows.length']) expect(diffOf('src/total.ts')).toContain(line)
    expect(diffOf('src/long.ts')).toMatch(/ {3}\/\/ step 0\n[\s\S]*\+ {2}return rows\.length/)
    expect(diffOf('src/long.ts')).not.toContain('something else')
    expect(sent.split('diff --git').length).toBe(4)
    expect(sent).toContain('-export const [is] = [1]')
    expect(await read(sized(1_000, 2_000, 3_000))).toContain('<diff repository="app">\nFILES')
    const functions = await read(sized(1_000, 2_000, 90_000))
    expect(functions).toContain('<diff repository="app">\nFUNCTIONS')
    expect(functions).not.toContain('no need to open them')
    expect(await read(sized(1_000, 90_000, 90_000))).toContain('<diff repository="app">\nPLAIN')
    expect(await read(sized(100_000, 100_000, 100_000))).toContain('<diff repository="app">\nPLAIN')
    const long = await read(sized(130_000, 0, 0))
    expect(long).not.toContain('<diff')
    expect(long).toMatch(/The whole diff is in the file \S+app\.diff: read it\./)
  })

  it('does not give to read what Specrails itself gave the project to open its pages in a test', async () => {
    const id = building(), diffOf = (round: number): string => fs.readFileSync(path.join(env.projectHome, 'specs', String(id), 'reviews', String(round), 'app.diff'), 'utf8')
    write('src/export.ts', 'one\n'); write('test/page.mjs', PAGE_DRIVER_SOURCE)
    await reviewSpec(env, id, deps())
    expect(prompts[0]!.prompt).toContain('- test/page.mjs (added): as Specrails gives it, not in the diff')
    for (const given of [prompts[0]!.prompt, diffOf(1)]) { expect(given).toContain('+one'); expect(given).not.toContain('export async function openPage') }
    // What its steps do is told in its own words, so nobody has to open it.
    expect(prompts[0]!.prompt).toMatch(/^test\/page\.mjs: a file that Specrails gives[^\n]*\n\nPage driver: opens a page[\s\S]*await page\.press\('Pay', \{ times: 2 \}\)/m)
    // Changed, it is part of the work like any other file.
    write('test/page.mjs', PAGE_DRIVER_SOURCE.replace('LIMIT = 10_000', 'LIMIT = 90_000'))
    await reviewSpec(env, id, deps(), { full: true })
    expect(prompts[1]!.prompt).toContain('- test/page.mjs (added)\n')
    expect(prompts[1]!.prompt).not.toContain('# What opens its pages')
    expect(diffOf(2)).toContain('LIMIT = 90_000')
  })

  it('puts in the message only what the reviewer’s program can be given in one', async () => {
    const id = building(), { capabilities } = getAdapter('kimi'), before = capabilities.messageBytes
    capabilities.messageBytes = 24_000
    onTestFinished(() => { capabilities.messageBytes = before })
    const read = async (driver: string, diff: ReviewDeps['diff']): Promise<string> => { await reviewSpec(env, id, deps({ diff, reviewer: { driver, model: 'some' } }), { full: true }); return prompts.at(-1)!.system + prompts.at(-1)!.prompt }
    expect(await read('kimi', sized(1_000, 2_000, 2_000))).toContain('<diff repository="app">\nFILES')
    expect(await read('kimi', sized(1_000, 2_000, 30_000))).toContain('<diff repository="app">\nFUNCTIONS')
    expect(await read('kimi', sized(1_000, 30_000, 30_000))).toContain('<diff repository="app">\nPLAIN')
    const long = await read('kimi', sized(30_000, 30_000, 30_000))
    expect(long).toMatch(/The whole diff is in the file \S+app\.diff: read it\./)
    expect(Buffer.byteLength(long)).toBeLessThan(24_000)
    expect(await read('claude', sized(30_000, 30_000, 30_000))).toContain('<diff repository="app">\nFILES')
  })

  it('then only checks: it settles what it found, and a new finding counts only on what changed since', async () => {
    const id = building()
    write('src/export.ts', 'one\n')
    answers = ['{"summary":"s","findings":[{"blocking":true,"about":"defect","text":"Wrong separator.","file":"src/export.ts"}]}']
    await reviewSpec(env, id, deps())
    write('src/export.ts', 'two\n'); write('src/extra.ts', 'new\n')
    answers = ['{"summary":"Fixed.","resolved":["R1"],"findings":[{"blocking":true,"about":"defect","text":"The fix broke the header.","file":"src/export.ts"},{"blocking":true,"about":"defect","text":"I also dislike the list.","file":"src/list.ts"}]}']
    const second = await reviewSpec(env, id, deps({ reviewer: { driver: 'codex', model: 'gpt' } }))
    expect(second.round).toMatchObject({ round: 2, kind: 'check', approved: false })
    expect(second.dropped).toBe(1)
    expect(second.change.record.findings.map(finding => [finding.id, finding.state, finding.text])).toEqual([['R1', 'closed', 'Wrong separator.'], ['R2', 'open', 'The fix broke the header.']])
    const sent = prompts[1]!
    expect(sent.system).toContain('This is a check after corrections')
    expect(sent.prompt).toContain('# Findings still open:\n- R1 (blocks): Wrong separator. [src/export.ts]')
    expect(sent.prompt).toContain('Files that changed since the last review:\n- src/export.ts\n- src/extra.ts')
    // The rest was reviewed already: it is in a file, for when something of this depends on it.
    const diffFile = path.join(env.projectHome, 'specs', String(id), 'reviews', '2', 'app.diff')
    expect(sent.prompt).toContain(`What changed since the last review is below, with every line of the short files it changes: there is no need to open them; the whole diff of the work is in the file ${diffFile}`)
    expect(sent.prompt).toMatch(/<diff repository="app">[\s\S]*-one\n\+two[\s\S]*\+new[\s\S]*<\/diff>/)
    expect(fs.readFileSync(diffFile, 'utf8')).toMatch(/new file mode[\s\S]*\+two/)
    // A driver whose tools cannot be filtered is confined by its read-only sandbox instead.
    expect(sent.policy).toMatchObject({ permissions: 'read-only', subagents: 'disabled' })
    answers = ['{"summary":"All good.","resolved":["R2"],"findings":[]}']
    expect((await reviewSpec(env, id, deps())).round).toMatchObject({ round: 3, kind: 'check', approved: true })
    await expect(reviewSpec(env, id, deps())).rejects.toMatchObject({ code: 'invalid-state' })
    // Only the person can open the door to another full review.
    expect((await reviewSpec(env, id, deps(), { full: true })).round).toMatchObject({ round: 4, kind: 'full' })
  })

  it('judges in its checks what is asked for since, though no file that shows it changed', async () => {
    const id = building(), since = (): string[] => criteriaSinceReview(env, id, loadSpec(env, id).record)
    write('src/export.ts', 'one\n')
    await reviewSpec(env, id, deps())
    expect(since()).toEqual([])
    changeSpec(PERSON, env, id, (record, at) => amend(record, { change: 'changed', criterionId: 'C1', text: 'The Export button is above the list.', reason: 'They asked.', by: 'person' }, 'alone', at).record)
    expect(since()).toEqual(['C1'])
    // The content it read is the same, and it counts for nothing here: it is read again.
    const beside = reviewBeside(env, id, deps(), loadSpec(env, id).record, [])
    expect(beside).toBeDefined(); beside!.drop()
    answers = ['{"summary":"s","findings":[{"blocking":true,"about":"criterion","ref":"C1","text":"It is below the list."},{"blocking":true,"about":"defect","text":"I also dislike the list.","file":"src/list.ts"}]}']
    const second = await reviewSpec(env, id, deps())
    expect(prompts.at(-1)!.prompt).toContain('Criteria added or changed since the last review, or shown for the first time: nobody has judged them as they are now:\n- C1')
    // All the work has to do with a criterion that nobody has judged yet.
    expect(prompts.at(-1)!.prompt).toMatch(/The whole diff is in the file \S+, and below[\s\S]*\+one/)
    expect([second.dropped, second.change.record.findings.map(finding => finding.text)]).toEqual([1, ['It is below the list.']])
    expect(since()).toEqual([])
  })

  it('after the branch took its base in, reviews only the Spec’s own work, as the pull request reads it', async () => {
    git('branch', '-M', 'main'); git('checkout', '-q', '-b', 'spec/1')
    const id = building()
    writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: git('rev-parse', 'HEAD').trim(), branch: 'spec/1', baseBranch: 'main' }], createdAt: '2026-12-18T10:00:00.000Z' })
    write('src/export.ts', 'one\n'); git('add', '-A'); git('commit', '-q', '-m', 'export')
    answers = ['{"summary":"s","findings":[{"blocking":true,"about":"defect","text":"Wrong separator.","file":"src/export.ts"}]}']
    await reviewSpec(env, id, deps())
    // Another delivery lands on main; this branch merges it to clear a conflict, then fixes its finding.
    git('checkout', '-q', 'main'); write('src/combo.ts', 'combo\n'); write('src/list.test.ts', '// combo test\n'); git('add', '-A'); git('commit', '-q', '-m', 'combos')
    git('checkout', '-q', 'spec/1'); git('merge', '-q', '--no-edit', 'main'); write('src/export.ts', 'two\n')
    answers = ['{"summary":"Fixed.","resolved":["R1"],"findings":[]}']
    expect((await reviewSpec(env, id, deps())).round).toMatchObject({ round: 2, kind: 'check', approved: true })
    const sent = prompts[1]!
    expect(sent.prompt).toContain('Files that changed since the last review:\n- src/export.ts')
    expect(sent.prompt).not.toContain('src/combo.ts')
    expect(sent.prompt).toContain('Tests that existed before and were modified or removed: none')
    expect(fs.readFileSync(path.join(env.projectHome, 'specs', String(id), 'reviews', '2', 'app.diff'), 'utf8')).not.toContain('combo')
  })

  it('gives one more check to work whose branch took its base in after the reviews were used up', async () => {
    git('branch', '-M', 'main'); git('checkout', '-q', '-b', 'spec/1')
    const id = building()
    writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: git('rev-parse', 'HEAD').trim(), branch: 'spec/1', baseBranch: 'main' }], createdAt: '2026-12-18T10:00:00.000Z' })
    for (const content of ['one', 'two', 'three']) { write('src/export.ts', `${content}\n`); answers = ['{"summary":"s","findings":[]}']; await reviewSpec(env, id, deps()) }
    await expect(reviewSpec(env, id, deps())).rejects.toMatchObject({ code: 'invalid-state' })
    expect(baseMovedSinceReview(env, id)).toBe(false)
    git('add', '-A'); git('commit', '-q', '-m', 'export')
    git('checkout', '-q', 'main'); write('src/combo.ts', 'combo\n'); git('add', '-A'); git('commit', '-q', '-m', 'combos')
    git('checkout', '-q', 'spec/1'); git('merge', '-q', '--no-edit', 'main')
    // The last round read the work from where it started: what it read is not this.
    expect(baseMovedSinceReview(env, id)).toBe(true)
    answers = ['{"summary":"Fine.","findings":[]}']
    expect((await reviewSpec(env, id, deps())).round).toMatchObject({ round: 4, kind: 'check', approved: true })
    expect(baseMovedSinceReview(env, id)).toBe(false)
    await expect(reviewSpec(env, id, deps())).rejects.toMatchObject({ code: 'invalid-state' })
  })

  it('asks again when the reviewer does not answer as asked, and then says it is Specrails that failed', async () => {
    const id = building()
    write('src/export.ts', 'one\n')
    answers = ['It all looks good to me!', '{"summary":"ok","findings":[]}']
    const outcome = await reviewSpec(env, id, deps())
    expect(outcome.round.approved).toBe(true)
    expect(new Set(prompts.map(prompt => prompt.sessionId)).size).toBe(2)
    answers = ['nope', 'still nope']
    await expect(reviewSpec(env, id, deps())).rejects.toBeInstanceOf(HarnessFailure)
    // A failed review is not a round: nothing was written.
    expect(loadSpec(env, id).record.reviews).toHaveLength(1)
    // Nor is it the end of that round: once the reviewer can answer, it is done.
    expect((await reviewSpec(env, id, deps())).round.approved).toBe(true)
    expect(loadSpec(env, id).record.reviews).toHaveLength(2)
  })

  it('tells the accounts of every call the reviewer made', async () => {
    const calls: SpecModelCall[] = []
    env = { ...env, noteModelCall: call => { calls.push(call) } }
    const id = building()
    write('src/export.ts', 'one\n')
    answers = ['It all looks good to me!', '{"summary":"ok","findings":[]}']
    await reviewSpec(env, id, deps())
    expect(calls.map(call => [call.kind, call.specId, call.provider, call.model, call.costUsd, call.ok])).toEqual([['reviewer', id, 'claude', 'opus', 0.1, false], ['reviewer', id, 'claude', 'opus', 0.1, true]])
    // With how long its requests got, which the price of some models goes by.
    expect(calls.map(call => call.context?.usedTokens)).toEqual([1200, 1200])
  })

  it('tells them too of the ones that failed: what they spent counts for the limits, and no round is used', async () => {
    const calls: SpecModelCall[] = [], overloaded = { error: 'API Error: 529 Overloaded' }
    env = { ...env, noteModelCall: call => { calls.push(call) } }
    const id = building()
    write('src/export.ts', 'one\n')
    answers = [overloaded, overloaded]
    await expect(reviewSpec(env, id, deps())).rejects.toMatchObject({ needs: { of: 'claude', why: 'provider', said: overloaded.error } })
    expect(calls.map(call => [call.specId, call.costUsd, call.ok])).toEqual([[id, 0.1, false], [id, 0.1, false]])
    expect(loadSpec(env, id).record.reviews).toEqual([])
  })

  it('needs a checkout to look at', async () => {
    const id = building()
    fs.rmSync(path.join(env.projectHome, 'specs', String(id), 'workspace.json'))
    await expect(reviewSpec(env, id, deps())).rejects.toMatchObject({ code: 'not-building' })
  })
})

describe('a review that is read while whoever built the work still tries it', () => {
  const running = [{ key: 'C1', repositoryId: 'app', command: 'npm', args: ['test'] }]
  const ahead = (id: number, record = loadSpec(env, id).record): ReturnType<typeof reviewAhead> => reviewAhead(env, id, deps(), record, running)
  const finding = (over: object): object => ({ blocking: false, about: 'defect', text: 'x', file: 'src/export.ts', ...over })
  const says = (...findings: object[]): string => JSON.stringify({ summary: 's', findings })
  const left = (id: number): string[] => leftByReadAhead(env, id, loadSpec(env, id).record).map(item => item.id)

  it('is the full one, of the work as it was then, and says to the reviewer that nothing has run yet', async () => {
    const id = building()
    write('src/export.ts', 'one\n')
    answers = [says(finding({ quick: true }))]
    const read = ahead(id)!
    // Whoever built it goes on.
    write('src/list.ts', 'export const list = 2\n')
    expect((await read).round).toMatchObject({ round: 1, kind: 'full', approved: true })
    expect(prompts[0]!.prompt).toContain('whoever built it is trying it while you read')
    expect(prompts[0]!.prompt).toContain('- C1: npm test')
    expect(prompts[0]!.prompt).not.toContain('+export const list = 2')
    // What came after it is what the next one checks.
    answers = [says()]
    expect((await reviewSpec(env, id, deps())).round).toMatchObject({ round: 2, kind: 'check' })
    expect(prompts[1]!.prompt).toContain('Files that changed since the last review:\n- src/list.ts')
    expect(prompts[1]!.prompt).toContain('+export const list = 2')
    expect(prompts[1]!.prompt).not.toContain('+one')
  })

  it('does not take the name of a content that moved while it was being named', async () => {
    const id = building()
    write('src/export.ts', 'one\n')
    vi.mocked(env.verification.identify).mockImplementation(async () => { write('src/export.ts', 'two\n'); return 'the name of two' })
    expect((await ahead(id)!).round.candidateHash).not.toBe('the name of two')
    vi.mocked(env.verification.identify).mockImplementation(async () => 'the name of this one')
    const still = building()
    expect((await ahead(still)!).round.candidateHash).toBe('the name of this one')
  })

  it('leaves to whoever built the work what is surely still so, until they are told', async () => {
    const id = building()
    write('src/export.ts', 'one\n'); write('src/other.ts', 'one\n')
    answers = [says(finding({ quick: true }), finding({ blocking: true, harm: 'twice', file: 'src/other.ts' }), finding({ text: 'Only to be said.' }), finding({ quick: true, file: undefined }))]
    await ahead(id)
    expect(left(id)).toEqual(['R1', 'R2', 'R4'])
    // They may have put that one right already: the check says it. So may they the one that names no file.
    write('src/other.ts', 'two\n')
    expect(left(id)).toEqual(['R1'])
    readAheadTold(env, id, loadSpec(env, id).record)
    expect(left(id)).toEqual([])
    // What it read is still known: nothing else is judged again.
    expect(criteriaSinceReview(env, id, loadSpec(env, id).record)).toEqual([])
  })

  it('goes by where in a file it is, when it says it: what changed far from there did not put it right', async () => {
    const id = building(), file = (at = 0): string => Array.from({ length: 60 }, (_, index) => `line ${index + 1}${index + 1 === at ? ', another' : ''}\n`).join('')
    write('src/export.ts', file())
    answers = [says(finding({ quick: true, line: 40 }), finding({ quick: true }))]
    await ahead(id)
    write('src/export.ts', file(5))
    // The one that does not say where may be right already.
    expect(left(id)).toEqual(['R1'])
    write('src/export.ts', file(33))
    expect(left(id)).toEqual([])
    fs.rmSync(path.join(repo, 'src/export.ts'))
    expect(left(id)).toEqual([])
  })

  it('leaves nothing of a round that was not read ahead: its delivery said it', async () => {
    const id = building()
    write('src/export.ts', 'one\n')
    answers = [says(finding({ quick: true }))]
    await reviewSpec(env, id, deps())
    expect(left(id)).toEqual([])
    expect(isUntold(env, id, loadSpec(env, id).record)).toBe(false)
  })

  it('is known to have been told to nobody until it is, or another one comes', async () => {
    const [id, other] = [building(), building()]
    write('src/export.ts', 'one\n')
    await ahead(id); await ahead(other)
    expect(isUntold(env, id, loadSpec(env, id).record)).toBe(true)
    readAheadTold(env, id, loadSpec(env, id).record)
    write('src/export.ts', 'two\n')
    await reviewSpec(env, other, deps())
    for (const spec of [id, other]) expect(isUntold(env, spec, loadSpec(env, spec).record)).toBe(false)
  })

  it('starts nothing with nothing written, nor when the full review was made', async () => {
    const id = building()
    expect(ahead(id)).toBeUndefined()
    write('src/export.ts', 'one\n')
    await ahead(id)
    write('src/export.ts', 'two\n')
    expect(ahead(id)).toBeUndefined()
    expect(loadSpec(env, id).record.reviews).toHaveLength(1)
  })

  it('has a criterion that nothing showed yet judged by the check, with the whole change', async () => {
    const id = building(), { record } = loadSpec(env, id)
    write('src/export.ts', 'one\n')
    await ahead(id, { ...record, proofs: [] })
    expect(prompts[0]!.prompt).toContain('Proof: not said yet')
    expect(criteriaSinceReview(env, id, loadSpec(env, id).record)).toEqual(['C1'])
    await reviewSpec(env, id, deps())
    expect(prompts[1]!.prompt).toContain('or shown for the first time: nobody has judged them as they are now:\n- C1')
    expect(prompts[1]!.prompt).toContain('+one')
  })
})

describe('a review that is read while the same content is verified', () => {
  const spotless = (over: Partial<VerificationResult> = {}): VerificationResult => ({ apiVersion: 1, status: 'passed', deliverable: true, reused: false, scoped: false, candidateHash: 'verified', planHash: 'p', receiptId: 'r', completedAt: '2026-12-18T10:00:00.000Z', checks: [],
    counts: { passed: 1, new: 0, preexisting: 0, flaky: 0, environment: 0, 'not-run': 0 }, summary: 's', fingerprint: 'f', repeats: 0, ...over })
  const ran = (result: VerificationResult['checks'][number]['class']): VerificationResult => spotless({ status: result === 'new' ? 'failed' : 'passed', deliverable: result !== 'new', checks: [{ key: 'suite', kind: 'check', repositoryId: 'app', command: 'npm', args: ['test'], cwd: '.', class: result, exitCode: result === 'passed' ? 0 : 1, durationMs: 1, output: '' }] })
  const beside = (id: number, over: Partial<ReviewDeps> = {}, signal?: AbortSignal): ReturnType<typeof reviewBeside> => reviewBeside(env, id, deps(over), loadSpec(env, id).record, [{ key: 'C1', repositoryId: 'app', command: 'npm', args: ['test'] }], signal)
  const reviews = (id: number): number => loadSpec(env, id).record.reviews.length
  /** Until the reviewer has been given the work. */
  const reading = (): Promise<void> => vi.waitFor(() => { expect(prompts.at(-1)?.prompt).toBeTruthy() })

  it('counts, on the content that passed, once everything passes with nothing to tell the reviewer', async () => {
    const id = building()
    write('src/export.ts', 'one\n')
    answers = ['{"summary":"s","findings":[{"blocking":false,"about":"defect","text":"A typo."}]}']
    const review = beside(id)!
    await reading()
    // Nothing is written while it is not known whether it counts.
    expect(reviews(id)).toBe(0)
    expect(prompts[0]!.prompt).toContain('- C1: npm test')
    expect(prompts[0]!.prompt).toContain('Your review counts only if every one of them passes')
    expect((await review.settle(spotless()))!.round).toMatchObject({ round: 1, approved: true, candidateHash: 'verified' })
    expect(loadSpec(env, id).record.findings).toMatchObject([{ id: 'R1', blocking: false }])
  })

  it.each([
    ['something fails', ran('new')],
    ['something was already failing, which the reviewer has to be told', ran('preexisting')],
    ['a test passes only sometimes', ran('flaky')],
  ])('is thrown away when %s, and uses up none of the reviews', async (_what, verification) => {
    const id = building()
    write('src/export.ts', 'one\n')
    const review = beside(id)!
    await reading()
    expect(await review.settle(verification)).toBeUndefined()
    expect(reviews(id)).toBe(0)
    // The one that follows is a full one, with the results in front.
    answers = []
    expect((await reviewSpec(env, id, deps())).round).toMatchObject({ round: 1, kind: 'full' })
  })

  it('is thrown away when the content moved while it was being read', async () => {
    const id = building()
    write('src/export.ts', 'one\n')
    const review = beside(id)!
    await reading()
    write('src/export.ts', 'two\n')
    expect(await review.settle(spotless())).toBeUndefined()
    expect(reviews(id)).toBe(0)
  })

  it('does not start when it would not count: the last run was not clean, the unchanged code fails, the same content was read, or no review is left', async () => {
    const id = building(), started = (): boolean => { const review = beside(id); review?.drop(); return review !== undefined }
    write('src/export.ts', 'one\n')
    storeVerification(env.projectHome, id, { state: {}, last: ran('new') })
    expect(started()).toBe(false)
    storeVerification(env.projectHome, id, { state: {}, last: ran('passed'), baseline: { status: 'red' } })
    expect(started()).toBe(false)
    storeVerification(env.projectHome, id, { state: {}, baseline: { status: 'green' } })
    expect(started()).toBe(true)
    for (const content of ['one', 'two', 'three']) {
      write('src/export.ts', `${content}\n`); answers = []
      await reviewSpec(env, id, deps())
      expect(started(), content).toBe(false)
    }
    write('src/export.ts', 'four\n')
    expect(started()).toBe(false)
  })

  it('is cut with what it was read for, says what it had spent, and leaves nobody waiting', async () => {
    const calls: SpecModelCall[] = [], id = building(), cut = new AbortController()
    env = { ...env, noteModelCall: call => { calls.push(call) } }
    write('src/export.ts', 'one\n')
    // A reviewer that does not end its turn until it is interrupted.
    const silent = host(), acquire = silent.acquire
    silent.acquire = async scope => { const client = await acquire(scope); return { ...client, request: async (method: string, params?: Record<string, unknown>) => method === 'session.send' ? {} as never : client.request(method === 'session.interrupt' ? 'session.send' : method, method === 'session.interrupt' ? { input: { text: '' } } : params) } }
    const review = beside(id, { host: silent }, cut.signal)!
    await vi.waitFor(() => { expect(prompts).toHaveLength(1) })
    cut.abort(new Error('taken over'))
    await expect(review.settle(spotless())).rejects.toThrow('taken over')
    expect(reviews(id)).toBe(0)
    expect(calls.map(call => [call.ok, call.context?.usedTokens])).toEqual([[false, 1200]])
  })
})
