import { createHash } from 'crypto'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { commitWorktreeAndVerify, defaultGitRunner } from '../../../worktree-manager'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import type { ProjectionOp, ProjectionSink, PumpListener } from '../../agent-sessions'
import { AGENT, PERSON } from '../../specs/domain/spec-history'
import { acceptCriteria, applyReaderPass, registerProof, saveSpec, startBuilding, type SpecMode } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import type { VerificationRequest, VerificationResult } from '../domain/verification'
import { specState, type BuildEnv } from './build-service'
import { deliver, type DeliverDeps, type DeliverOptions, type DeliverOutcome } from './deliver-service'
import { presentIntent } from './intent-service'
import type { BuilderActs } from './left-apart'
import { workExclusions, writeSpecWorkspace } from './spec-workspace'

// With real Git and the real commit: what is written in the checkout by whoever tries the app, and by the agent.

let root: string, repo: string, env: BuildEnv, reads: number, whileRead: (() => void) | undefined
/** What the audit says that the agent did, and when its turns ended. */
let acts: Array<{ at: string; what: string }>, turns: string[]
/** When the agent had last told them something, by the time they wrote their yes; and what the reviewer finds next. */
let told: string | undefined, finds: string[]
const DATA = 'data/orders.json', proof = { repositoryId: 'app', command: 'npm', args: ['test'] }
const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
const write = (file: string, content: string): void => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), content) }
const did = (what: string): void => { acts.push({ at: new Date().toISOString(), what }) }
/** The clock moves on between what one does and the other: the agent ends its turn, and somebody opens the app. */
const later = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 15))
const endsItsTurn = async (): Promise<void> => { await later(); turns.push(new Date().toISOString()); await later() }

/** As Core names a content: every file that Git has or would take, besides the ones left out. */
function identify({ repositories: [{ exclude = [] }] }: VerificationRequest['workspace']): string {
  const files = git('ls-files', '-co', '--exclude-standard').split('\n').filter(file => file && !exclude.includes(file)).sort()
  return createHash('sha256').update(JSON.stringify(files.map(file => [file, fs.existsSync(path.join(repo, file)) ? fs.readFileSync(path.join(repo, file), 'utf8') : null]))).digest('hex')
}
function passed(request: VerificationRequest): VerificationResult {
  const checks = (request.proofs ?? []).map(item => ({ key: item.key!, kind: 'proof' as const, ...proof, cwd: '.', class: 'passed' as const, exitCode: 0, durationMs: 1, output: '' }))
  return { apiVersion: 1, status: 'passed', deliverable: true, reused: false, scoped: false, candidateHash: identify(request.workspace), planHash: 'p', receiptId: 'r', completedAt: new Date().toISOString(), checks,
    counts: { passed: checks.length, new: 0, preexisting: 0, flaky: 0, environment: 0, 'not-run': 0 }, summary: 's', fingerprint: 'f', repeats: 0 }
}
/** A reviewer that finds nothing. `whileRead` happens as it reads, once the machine has ended. */
function reviewer(): DeliverDeps['review'] {
  let listener: PumpListener, sink: ProjectionSink
  const read = async (): Promise<void> => {
    reads += 1
    await vi.waitFor(() => expect(env.verification.verify).toHaveBeenCalled())
    await later()
    whileRead?.(); whileRead = undefined
    await later()
    const ops = [{ kind: 'turn.closed', turnId: 't', origin: 'user', status: 'completed', text: JSON.stringify({ summary: 'Fine.', findings: finds.splice(0).map(text => ({ text, blocking: false, file: 'src/orders.js' })) }), error: null, failure: null, usage: {}, context: null } as unknown as ProjectionOp]
    sink.apply('s', 1, ops); listener('s', ops, {} as never)
  }
  return { scope: 'proj', reviewer: { driver: 'claude', model: 'opus' }, host: {
    acquire: async () => ({ initialize: { drivers: [{ id: 'claude', displayName: 'Claude', capabilities: { toolFiltering: true } }] }, onEvent: () => () => {}, onLagged: () => () => {}, onClose: () => () => {}, close: async () => {},
      request: async (method: string) => { if (method === 'session.send') void read(); return {} } }),
    track: async (_scope: string, _id: string, givenSink: ProjectionSink, givenListener: PumpListener) => { sink = givenSink; listener = givenListener }, untrack: () => {},
  } as never }
}
const agent: BuilderActs = { did: since => acts.length ? acts.filter(act => act.at >= since) : undefined, turnsEnded: since => turns.filter(end => end > since) }
const asks = (id: number, options: DeliverOptions = {}): Promise<DeliverOutcome> => deliver(AGENT, env, id, { review: reviewer(), agent, theirYes: () => ({ told }),
  commit: (checkout, message) => commitWorktreeAndVerify(defaultGitRunner, checkout.path, message, workExclusions(checkout)), head: async () => git('rev-parse', 'HEAD'), hasRemote: async () => false,
  publish: async () => ({ state: 'local-only' }), push: async () => ({ state: 'pushed' }) }, options)
const yes: DeliverOptions = { personSaidYes: true, words: 'yes' }
const wentOut = (): string[] => git('show', '--name-only', '--format=', 'HEAD').split('\n')

/** A Spec whose work is written and ready to be delivered. */
function built(mode: SpecMode): number {
  const id = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Orders', problem: 'P', outcome: 'An order can be written down.', criteria: [{ text: 'There is a New order button.' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => registerProof(startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at), mode, at, 'conv-1'), { criterionId: 'C1', kind: 'test', command: proof }, at))
  writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: git('rev-parse', 'HEAD'), branch: 'main', baseBranch: 'main' }], createdAt: new Date().toISOString() })
  write('src/orders.js', 'export const order = 1\n'); did('src/orders.js')
  return id
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'left-apart-')))
  repo = path.join(root, 'checkout')
  write('src/app.js', 'export const app = 1\n'); write('data/shop.json', '{"name":"Shop"}\n')
  execFileSync('git', ['init', '-q', '-b', 'main', repo]); git('config', 'user.name', 't'); git('config', 'user.email', 't@example.com'); git('add', '-A'); git('commit', '-q', '-m', 'base')
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { identify: vi.fn(async workspace => identify(workspace)), baseline: vi.fn(), verify: vi.fn(async (request: VerificationRequest) => ({ result: passed(request), state: {} })) } }
  acts = []; turns = []; reads = 0; whileRead = undefined; told = undefined; finds = []
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('what is written in the checkout while the agent does nothing', () => {
  it('does not go out, and a yes given after trying the app is a yes to the work they were asked about', async () => {
    const id = built('live')
    expect(await asks(id)).toMatchObject({ delivered: false, step: 'confirmation' })
    await endsItsTurn()
    // They try it: what they write down is kept in a new file of the app, and in one that the project had.
    write(DATA, '[{"name":"Whoever tried it"}]'); write('data/shop.json', '{"name":"Shop","orders":1}\n')
    await later()
    expect(await asks(id, yes)).toMatchObject({ delivered: true, apart: [DATA, 'data/shop.json'] })
    expect([reads, wentOut()]).toEqual([1, ['src/orders.js']])
    // It is where they left it, and what went out is what the Spec says.
    expect(fs.readFileSync(path.join(repo, DATA), 'utf8')).toContain('Whoever tried it')
    const { record, candidateHash, gaps } = await specState(env, id)
    expect([record.delivery!.candidateHash, gaps]).toEqual([candidateHash, []])
    // They go on with it: more of the same is not told twice, and does not bring the work back.
    write(DATA, '[{"name":"Whoever tried it"},{"name":"Again"}]')
    expect((await specState(env, id)).candidateHash).toBe(candidateHash)
  })

  it('is told to the agent, and is the work again once the agent writes it', async () => {
    const id = built('live')
    await asks(id); await endsItsTurn()
    write(DATA, '[]'); await later()
    // Another answer than yes: nothing goes out, and it stays apart all the same.
    expect(await asks(id)).toMatchObject({ delivered: false, step: 'confirmation', apart: [DATA] })
    did(`cat ${DATA}`); await later()
    expect(await asks(id)).not.toHaveProperty('apart')
    did(DATA); await later(); write(DATA, '[{"name":"Sample order"}]'); await later()
    expect(await asks(id, yes)).toMatchObject({ delivered: false, step: 'confirmation', reason: expect.stringContaining('not the one they were asked about') })
    expect(await asks(id, yes)).toMatchObject({ delivered: true })
    expect(wentOut()).toEqual([DATA, 'src/orders.js'])
  })

  it('is the work when the agent may have written it, and when the work has that file too', async () => {
    const id = built('live')
    await asks(id); await later()
    // Still in its turn: a command of its own writes a file that nothing names.
    did('npm run seed'); await later(); write(DATA, '[]'); await later()
    expect(await asks(id, yes)).toMatchObject({ delivered: false, step: 'confirmation' })
    await endsItsTurn()
    write('src/orders.js', 'export const order = 2\n'); await later()
    expect(await asks(id, yes)).toMatchObject({ delivered: false, step: 'confirmation' })
    // Nothing it ever did is known: nothing can be told apart from it.
    acts = []; await endsItsTurn(); write('data/other.json', '[]'); await later()
    expect(await asks(id, yes)).toMatchObject({ delivered: false, step: 'confirmation' })
  })
})

describe('what a yes in words is given to', () => {
  const NOT_IT = 'not the one they were asked about', edits = async (file: string, content?: string): Promise<void> => { did(file); await later(); if (content === undefined) fs.rmSync(path.join(repo, file)); else write(file, content); await later() }
  const tells = async (): Promise<void> => { told = new Date().toISOString(); await endsItsTurn() }

  it('is the work they had in front: also what they asked for since, once its agent had told them', async () => {
    const id = built('live')
    await asks(id); await tells()
    // They ask for something else, it is done and told, and they say yes.
    await edits('src/orders.js', 'export const order = 2\n'); await edits('src/app.js'); await tells()
    expect(await asks(id, yes)).toMatchObject({ delivered: true })
    expect([reads, wentOut()]).toEqual([2, ['src/app.js', 'src/orders.js']])
  })

  it('is not what was changed after the last thing they were told, whatever was done to it', async () => {
    const id = built('live')
    await edits('src/more.js', 'export const more = 1\n')
    await asks(id); await tells()
    await edits('src/orders.js', 'export const order = 2\n')
    expect(await asks(id, yes)).toMatchObject({ delivered: false, step: 'confirmation', reason: expect.stringContaining(NOT_IT) })
    await tells(); await edits('src/more.js')
    expect(await asks(id, yes)).toMatchObject({ delivered: false, step: 'confirmation', reason: expect.stringContaining(NOT_IT) })
    // Nobody can tell when they were last told anything.
    await edits('src/orders.js', 'export const order = 3\n'); told = undefined
    expect(await asks(id, yes)).toMatchObject({ delivered: false, step: 'confirmation', reason: expect.stringContaining(NOT_IT) })
  })

  it('waits when the review of what changed left something that they have not been told', async () => {
    const id = built('live')
    finds = ['The button has no name for a screen reader.']
    expect(await asks(id)).toMatchObject({ delivered: false, step: 'confirmation', remarks: [expect.objectContaining({ id: 'R1' })] })
    await tells(); await edits('src/orders.js', 'export const order = 2\n'); await tells()
    finds = ['The new date is not checked.']
    expect(await asks(id, yes)).toMatchObject({ delivered: false, step: 'confirmation', reason: expect.stringContaining('they have not been told'), remarks: expect.arrayContaining([expect.objectContaining({ id: 'R2' })]) })
    // Told of it, they say yes to that same work.
    await tells()
    expect(await asks(id, yes)).toMatchObject({ delivered: true })
  })
})

describe('what is written while the reviewer reads', () => {
  it('stops the delivery when it is the work that changed: what goes out is what was checked', async () => {
    const id = built('alone')
    whileRead = () => { did('src/orders.js'); write('src/orders.js', 'export const order = 0\n') }
    const outcome = await asks(id)
    expect(outcome).toMatchObject({ delivered: false, step: 'verification', reason: expect.stringContaining('changed while it was being checked') })
    // Nobody is paid to read what nothing ran on.
    expect([reads, git('log', '--format=%s'), loadSpec(env, id).record.reviews]).toEqual([1, 'base', []])
    expect(await asks(id)).toMatchObject({ delivered: true })
  })

  it('stays out when it is an app that saves its data, and the review counts', async () => {
    const id = built('alone')
    whileRead = () => { write(DATA, '[]'); write('data/shop.json', '{"name":"Shop","seen":true}\n') }
    expect(await asks(id)).toMatchObject({ delivered: true, apart: [DATA, 'data/shop.json'] })
    expect([reads, wentOut(), loadSpec(env, id).record.reviews.length]).toEqual([1, ['src/orders.js'], 1])
  })
})
