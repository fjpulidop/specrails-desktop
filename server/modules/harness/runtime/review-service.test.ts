import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, applyReaderPass, registerProof, saveSpec, startBuilding } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, type SpecModelCall } from '../../specs/runtime/spec-records'
import type { ProjectionOp, ProjectionSink, PumpListener } from '../../agent-sessions'
import type { AgentSessionHost } from './agent-run'
import type { BuildEnv } from './build-service'
import { HarnessFailure } from './harness-failure'
import { presentIntent } from './intent-service'
import { baseMovedSinceReview, reviewSpec, type ReviewDeps } from './review-service'
import { writeSpecWorkspace } from './spec-workspace'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, repo: string, env: BuildEnv
let prompts: Array<{ system: string; prompt: string; policy: unknown; sessionId: string; cwd: string }>
let answers: string[]
const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
const write = (file: string, content: string): void => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), content) }

/** The sessions that were ever opened: like Core, it never opens one of them again, closed or not. */
let used: Set<string>
/** A session host whose agent answers each prompt with the next entry of `answers`. */
function host(): AgentSessionHost {
  let listener: PumpListener | undefined, sink: ProjectionSink | undefined
  return {
    acquire: vi.fn(async () => ({ initialize: { drivers: [{ id: 'claude', displayName: 'Claude', capabilities: { toolFiltering: true } }, { id: 'codex', displayName: 'Codex', capabilities: { toolFiltering: false } }] as never },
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
          const text = answers.shift() ?? '{"summary":"Fine.","findings":[]}'
          setTimeout(() => { const ops = [{ kind: 'turn.closed', turnId: 't', origin: 'user', status: 'completed', text, error: null, failure: null, usage: { costUsd: 0.1 }, context: null } as unknown as ProjectionOp]; sink!.apply('s', 1, ops); listener!('s', ops, {} as never) }, 2)
        }
        return {} as never
      } })),
    track: vi.fn(async (_scope, _id, givenSink, givenListener) => { sink = givenSink; listener = givenListener }),
    untrack: vi.fn(),
  }
}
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
  it('hands the work to a read-only agent of its own, with the Spec and the diff as a file, and writes its findings into the Spec', async () => {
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
    expect(sent.prompt).toContain(`The whole diff is in the file ${diffFile}: read it.`)
    expect(fs.readFileSync(diffFile, 'utf8')).toContain('+export const exportCsv = () => 1')
    // The review left nothing in the checkout.
    expect(git('status', '--porcelain').trim().split('\n').map(line => line.trim()).sort()).toEqual(['?? src/export.ts', 'M src/list.test.ts'])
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
    // A driver whose tools cannot be filtered is confined by its read-only sandbox instead.
    expect(sent.policy).toMatchObject({ permissions: 'read-only', subagents: 'disabled' })
    answers = ['{"summary":"All good.","resolved":["R2"],"findings":[]}']
    expect((await reviewSpec(env, id, deps())).round).toMatchObject({ round: 3, kind: 'check', approved: true })
    await expect(reviewSpec(env, id, deps())).rejects.toMatchObject({ code: 'invalid-state' })
    // Only the person can open the door to another full review.
    expect((await reviewSpec(env, id, deps(), { full: true })).round).toMatchObject({ round: 4, kind: 'full' })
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
  })

  it('needs a checkout to look at', async () => {
    const id = building()
    fs.rmSync(path.join(env.projectHome, 'specs', String(id), 'workspace.json'))
    await expect(reviewSpec(env, id, deps())).rejects.toMatchObject({ code: 'not-building' })
  })
})
