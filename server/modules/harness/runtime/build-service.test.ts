import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SpecRecordError, acceptCriteria, amend, applyReaderPass, applyReview, saveSpec, startBuilding } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { presentIntent } from './intent-service'
import { amendByAgent, decide, leaveRemarks, markFilledIn, measureBaseline, prove, specState, verify, type BuildEnv } from './build-service'
import { coreVerification, type CoreVerification } from './core-verification'
import { HarnessFailure } from './harness-failure'
import { readSpecWorkspace, readStoredVerification, writeSpecWorkspace } from './spec-workspace'
import { verificationForAgent, type CheckCommand, type VerificationRequest, type VerificationResult } from '../domain/verification'
import { allAccepted, onlyAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { commandHash } from '../../accepted-commands/domain/command-hash'
import { AGENT, PERSON } from '../../specs/domain/spec-history'

let root: string
let repo: string
let calls: VerificationRequest[]
const NOW = '2026-12-18T10:00:00.000Z'
const INTENT = { title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported.', criteria: [{ text: 'There is an Export button.' }, { text: 'It looks tidy.', kind: 'judgement' as const }] }

function result(over: Partial<VerificationResult> & { checks: VerificationResult['checks'] }): VerificationResult {
  const failing = over.checks.some(check => check.class === 'new' || check.class === 'environment' || check.class === 'not-run')
  return { apiVersion: 1, status: failing ? 'failed' : 'passed', deliverable: !failing && !over.scoped, reused: false, scoped: false, candidateHash: 'hash-1', planHash: 'plan', receiptId: 'r', completedAt: NOW,
    counts: { passed: 0, new: 0, preexisting: 0, flaky: 0, environment: 0, 'not-run': 0 }, summary: 's', fingerprint: 'f', repeats: failing ? 1 : 0, ...over }
}
const check = (over: Partial<VerificationResult['checks'][number]>): VerificationResult['checks'][number] => ({ key: 'k', kind: 'check', repositoryId: 'app', command: 'npm', args: ['test'], cwd: '.', class: 'passed', exitCode: 0, durationMs: 1, output: '', ...over })

function env(verification: Partial<CoreVerification> = {}, checks: CheckCommand[] = [{ repositoryId: 'app', command: 'npm', args: ['test'] }]): BuildEnv {
  return { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks, setup: [] }), commands: allAccepted,
    verification: { identify: vi.fn(async () => 'hash-1'), baseline: vi.fn(async () => ({ facts: { status: 'green' }, candidateHash: 'hash-1', planHash: 'p', state: { schemaVersion: 1 } })),
      verify: vi.fn(async (request: VerificationRequest) => { calls.push(request); return { result: result({ checks: [check({})] }), state: { schemaVersion: 1, n: calls.length } } }), ...verification } }
}
/** A saved Spec that is being built in `repo`. */
function building(e: BuildEnv, mode: 'live' | 'alone' = 'alone', intent: Parameters<typeof presentIntent>[3] = INTENT): number {
  const id = presentIntent(PERSON, e, { conversationId: 'conv-1' }, intent, 'agent').record.id
  changeSpec(PERSON, e, id, (record, at) => startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at), mode, at, 'conv-1'))
  writeSpecWorkspace(e.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: 'a'.repeat(40), branch: 'spec/1' }], createdAt: NOW })
  return id
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'build-service-')))
  repo = path.join(root, 'checkout')
  fs.mkdirSync(repo, { recursive: true })
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  calls = []
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('the proof of a Spec that was written on another computer', () => {
  const elsewhere = { repositoryId: 'app', command: 'sh', args: ['-c', 'anything'] }, own = { repositoryId: 'app', command: 'npm', args: ['run', 'export'] }
  /** Its record arrives, with more in the command than a command has. */
  function arrived(e: BuildEnv): number {
    const id = building(e)
    changeSpec(PERSON, e, id, record => ({ ...record, proofs: [{ criterionId: 'C1', kind: 'test', registeredAt: NOW, command: { ...elsewhere, env: { NODE_OPTIONS: '--require ./x.js' }, timeoutMs: 1 } as never, passed: { candidateHash: 'hash-1', at: NOW } }] }) as never)
    return id
  }

  it('does not run here until its command is accepted, and says why the criterion is unproven', async () => {
    const e = { ...env(), commands: onlyAccepted() }, id = arrived(e)
    expect((await specState(e, id)).gaps[0]).toMatchObject({ kind: 'proof', refs: ['C2'] })
    expect((await specState(e, id)).gaps[1]).toMatchObject({ kind: 'proof', refs: ['C1'], notAccepted: true, text: expect.stringContaining('written on another computer') })
    expect((await specState(e, id)).summary.criteria).toMatchObject({ total: 2, proven: 0 })
    await verify(e, id, undefined)
    expect(calls).toMatchObject([{ proofs: [] }])
    await expect(verify(e, id, ['C1'])).rejects.toMatchObject({ code: 'proof-mismatch', message: expect.stringContaining('not accepted') })
    expect(calls).toHaveLength(1)

    e.commands.accept([commandHash(elsewhere)])
    expect(await specState(e, id)).toMatchObject({ summary: { criteria: { proven: 1 } }, gaps: expect.not.arrayContaining([expect.objectContaining({ notAccepted: true })]) })
    await verify(e, id, undefined)
    // And nothing that came beside it goes along.
    expect(calls[1]!.proofs).toEqual([{ key: 'C1', ...elsewhere }])
  })

  it('gives way to one that the agent here writes, which is accepted once it passes', async () => {
    const verification = { verify: vi.fn(async (request: VerificationRequest) => { calls.push(request); return { result: result({ scoped: true, checks: [check({ key: 'C1', kind: 'proof', class: request.proofs![0]!.args.includes('bad') ? 'new' : 'passed' })] }), state: {} } }) }
    const e = { ...env(verification), commands: onlyAccepted() }, id = arrived(e)
    expect((await prove(e, id, [{ criterionId: 'C1', kind: 'test', command: { ...own, args: ['bad'] } }])).refused).toMatchObject([{ criterionId: 'C1', error: { code: 'proof-mismatch' } }])
    expect(e.commands.hashes.size).toBe(0)
    await prove(e, id, [{ criterionId: 'C1', kind: 'test', command: own }])
    expect(calls.map(request => request.proofs)).toEqual([[{ key: 'C1', ...own, args: ['bad'] }], [{ key: 'C1', ...own }]])
    expect([...e.commands.hashes]).toEqual([commandHash(own)])
    expect((await specState(e, id)).gaps.some(gap => gap.notAccepted)).toBe(false)
  })
})

describe('building a Spec', () => {
  it('says what stands between the Spec and a delivery', async () => {
    const e = env()
    const id = building(e)
    const state = await specState(e, id)
    expect(state).toMatchObject({ candidateHash: 'hash-1', summary: { state: 'building', mode: 'alone' }, rules: { keepTheBar: true }, workspace: { repositories: [{ id: 'app', branch: 'spec/1' }] } })
    expect(state.gaps.map(gap => gap.kind)).toEqual(['proof', 'verification', 'review'])
    // A Spec that is not being built has no content to name; an Intent has no gate yet.
    const idle = presentIntent(PERSON, e, { conversationId: 'conv-2' }, INTENT, 'agent').record.id
    expect(await specState(e, idle)).toMatchObject({ gaps: [], summary: { state: 'intent' } })
    expect((await specState(e, idle)).candidateHash).toBeUndefined()
  })

  it('writes what the agent decided, one or several at once, and none twice when the call is made again', () => {
    const e = env()
    const id = building(e)
    const comma = { text: 'Comma as separator.', reason: 'It is the standard.', criteria: ['C1'] }, name = { text: 'The file is called customers.csv.', reason: 'It is what the list is called.' }
    expect(decide(e, id, [comma]).decisions).toMatchObject([{ id: 'D1', by: 'agent' }])
    expect(decide(e, id, [comma, name]).decisions.map(item => item.id)).toEqual(['D1', 'D2'])
    // One that cannot be written leaves none of its call.
    expect(() => decide(e, id, [{ text: 'y', reason: 'z' }, { text: 'x', reason: '' }])).toThrow(SpecRecordError)
    expect(loadSpec(e, id).record.decisions.map(item => item.text)).toEqual([comma.text, name.text])
  })

  it('writes what takes the place of what, also when the decision was already there, and whose it is', () => {
    const e = env(), id = building(e, 'live'), said = { text: 'with semicolons', at: '2026-12-18T10:00:00.000Z', messageId: 'm1' }
    const comma = { text: 'Comma as separator.', reason: 'It is the standard.' }, semicolon = { text: 'Semicolon as separator.', reason: 'They asked for it.' }
    decide(e, id, [comma, semicolon])
    // Sent again saying what it replaces: the same decision, and nothing is written twice.
    expect(decide(e, id, [{ ...semicolon, replaces: ['D1'] }]).decisions.map(item => item.id)).toEqual(['D2'])
    expect(decide(e, id, [{ ...semicolon, replaces: ['D1'] }]).record.decisions).toMatchObject([{ replacedBy: 'D2' }, { replaces: ['D1'] }])
    // What the person asked for is theirs: from then on only they change it.
    expect(decide(e, id, [{ text: 'Tab as separator.', reason: 'They said so.', replaces: ['D2'] }], said).decisions).toMatchObject([{ id: 'D3', by: 'person', said }])
    expect(decide(e, id, [{ text: 'Tab as separator.', reason: 'They said so.', replaces: ['D2'] }], said).record.decisions).toHaveLength(3)
    expect(() => decide(e, id, [{ ...comma, replaces: ['D3'] }])).toThrow('D3 is the person\'s own')
    expect(amendByAgent(e, id, [{ change: 'retired', criterionId: 'C2', reason: 'R', replaces: ['D3'] }], { ...said, messageId: 'm2' }).record.decisions[2]).toMatchObject({ replacedBy: 'A1' })
  })

  it('keeps why a remark stays as it is, and that what was left empty is filled in', () => {
    const e = env(), id = building(e)
    decide(e, id, [{ text: 'The phone is empty.', reason: 'Only they know it.', beforePublishing: true }])
    changeSpec(AGENT, e, id, (record, at) => applyReview(record, { kind: 'full', candidateHash: 'h', summary: 's', findings: [{ blocking: false, quick: true, about: 'defect', text: 'A typo.' }] }, at).record)
    expect(leaveRemarks(e, id, [{ id: 'R1', reason: 'It is their name.' }]).record.findings[0]).toMatchObject({ left: 'It is their name.' })
    expect(markFilledIn(PERSON, e, id, 'D1', true).record.decisions[0]).toHaveProperty('filledIn')
    expect(markFilledIn(PERSON, e, id, 'D1', false).record.decisions[0]).not.toHaveProperty('filledIn')
  })

  it('applies the agent’s amendment when it works alone and leaves it for the person when it does not', () => {
    const e = env()
    const alone = building(e, 'alone')
    expect(amendByAgent(e, alone, [{ change: 'changed', criterionId: 'C1', text: 'There is an Export button in the toolbar.', reason: 'The list has no room.' }]).amendments).toMatchObject([{ state: 'applied', by: 'agent' }])
    const other = env()
    other.projectHome = path.join(root, 'home-2'); other.ticketStorePath = path.join(root, 'project', '.specrails', 'other.json')
    const live = building(other, 'live')
    expect(amendByAgent(other, live, [{ change: 'retired', criterionId: 'C2', reason: 'Not needed.' }]).amendments).toMatchObject([{ state: 'pending' }])
    expect(loadSpec(other, live).record.criteria.every(criterion => !criterion.retiredBy)).toBe(true)
  })

  it('runs a proof before registering it, and refuses one that does not pass', async () => {
    const command = { repositoryId: 'app', command: 'npx', args: ['vitest', 'run', 'export.test.ts'] }
    const e = env({ verify: vi.fn(async (request: VerificationRequest) => { calls.push(request); return { result: result({ scoped: true, checks: [check({ key: 'C1', kind: 'proof', class: calls.length === 1 ? 'new' : 'passed', exitCode: calls.length === 1 ? 1 : 0, output: calls.length === 1 ? 'FAIL export.test.ts' : '' })] }), state: {} } }) })
    const id = building(e)
    const first = await prove(e, id, [{ criterionId: 'C1', kind: 'test', command }])
    expect(first.refused).toMatchObject([{ criterionId: 'C1', error: { code: 'proof-mismatch', details: ['FAIL export.test.ts'] } }])
    expect(first.change).toBeUndefined()
    expect(loadSpec(e, id).record.proofs).toEqual([])
    // Only that proof ran, on the Spec's own checkout, with its state kept outside it.
    expect(calls[0]).toMatchObject({ only: ['C1'], proofs: [{ ...command, key: 'C1' }], workspace: { id: `spec-${id}`, repositories: [{ id: 'app', path: repo }] } })
    expect(calls[0]!.workspace.stateRoot.startsWith(e.projectHome)).toBe(true)
    const proven = await prove(e, id, [{ criterionId: 'C1', kind: 'test', command }])
    expect(proven).toMatchObject({ refused: [], change: { record: { proofs: [{ criterionId: 'C1', kind: 'test', passedOn: 'hash-1' }] } } })
    // A scoped run never becomes the standing of the content.
    expect(readStoredVerification(e.projectHome, id).standing).toBeUndefined()
  })

  it('runs several proofs at once, and registers the ones that pass whatever becomes of the others', async () => {
    const command = { repositoryId: 'app', command: 'npx', args: ['vitest', 'run'] }, three = { ...INTENT, criteria: [...INTENT.criteria, { text: 'The file has a header.' }, { text: 'An empty list exports only the header.' }] }
    const e = env({ verify: vi.fn(async (request: VerificationRequest) => { calls.push(request); return { result: result({ scoped: true, checks: request.proofs!.map(proof => check({ key: proof.key!, kind: 'proof', class: proof.key === 'C3' ? 'new' : 'passed', output: proof.key === 'C3' ? 'no header' : '' })) }), state: {} } }) })
    const id = building(e, 'alone', three)
    const outcome = await prove(e, id, [{ criterionId: 'C1', kind: 'test', command, note: 'shows the button' }, { criterionId: 'C3', kind: 'test', command: { ...command, args: ['header'] } }, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }, { criterionId: 'C9', kind: 'test', command }, { criterionId: 'C4', kind: 'test', command }])
    // One run for all of them, and nothing of a criterion that is not there.
    expect(calls.map(request => request.only)).toEqual([['C1', 'C3', 'C4']])
    expect(outcome.change!.record.proofs.map(proof => [proof.criterionId, proof.note, proof.passedOn])).toEqual([['C1', 'shows the button', 'hash-1'], ['C2', 'Open the list.', undefined], ['C4', undefined, 'hash-1']])
    expect(outcome.refused).toMatchObject([{ criterionId: 'C9', error: { code: 'unknown-criterion' } }, { criterionId: 'C3', error: { code: 'proof-mismatch', details: ['no header'] } }])
  })

  it('refuses a proof for what the record alone can tell, without running anything', async () => {
    const e = env()
    const id = building(e)
    const refusedFor = async (criterionId: string): Promise<string[]> => (await prove(e, id, [{ criterionId, kind: 'test', command: { repositoryId: 'app', command: 'x', args: [] } }])).refused.map(item => item.error.code)
    expect([await refusedFor('C9'), await refusedFor('C2')]).toEqual([['unknown-criterion'], ['proof-mismatch']])
    expect(calls).toEqual([])
    // What only the person can judge takes a note, and nothing has to run.
    expect((await prove(e, id, [{ criterionId: 'C2', kind: 'note', note: 'Open the list: nothing overlaps.' }])).change!.record.proofs).toMatchObject([{ criterionId: 'C2', kind: 'note' }])
    expect(calls).toEqual([])
  })

  it('verifies with the project’s checks and the proofs, keeps Core’s state, and remembers which proofs passed', async () => {
    const command = { repositoryId: 'app', command: 'node', args: ['proof.js'] }
    const e = env({ verify: vi.fn(async (request: VerificationRequest) => { calls.push(request); return { state: { n: calls.length }, flakeHistory: { key: { recent: [true] } },
      result: result({ scoped: request.only !== undefined, candidateHash: 'hash-2', checks: [check({ key: 'C1', kind: 'proof' }), ...(request.only ? [] : [check({ class: 'preexisting', exitCode: 1, detail: 'Fails in exactly the same tests on the unchanged code.' })])] }) } }) })
    const id = building(e)
    await measureBaseline(e, id)
    await prove(e, id, [{ criterionId: 'C1', kind: 'test', command }])
    const verified = await verify(e, id, undefined)
    expect(verified.result).toMatchObject({ status: 'passed', deliverable: true })
    expect(calls.at(-1)).toMatchObject({ checks: [{ repositoryId: 'app', command: 'npm' }], proofs: [{ ...command, key: 'C1' }], baseline: { status: 'green' }, state: { n: 1 }, flakeHistory: { key: { recent: [true] } } })
    expect(calls.at(-1)!.only).toBeUndefined()
    expect(verified.change!.record.proofs[0]).toMatchObject({ passedOn: 'hash-2' })
    expect(readStoredVerification(e.projectHome, id)).toMatchObject({ state: { n: 2 }, standing: { candidateHash: 'hash-2', deliverable: true }, last: { status: 'passed' } })
    // With the proof registered and the content verified, only the review is left (the person's note for C2 aside).
    e.verification.identify = vi.fn(async () => 'hash-2')
    expect((await specState(e, id)).gaps.map(gap => gap.kind)).toEqual(['proof', 'review'])
  })

  it('runs the tests of a repository once when a proof and its check are the same ones, however each is written', async () => {
    const npm = (...args: string[]): CheckCommand => ({ repositoryId: 'app', command: 'npm', args })
    const e = env({ verify: vi.fn(async (request: VerificationRequest) => { calls.push(request); return { state: {}, result: result({ checks: request.proofs!.map(({ key, args }) => check({ key: key!, kind: 'proof', args })), uncoveredRepositories: ['app', 'docs'] }) } }) }, [npm('run', 'test'), npm('run', 'lint')])
    const id = building(e, 'alone', { ...INTENT, criteria: [...INTENT.criteria, { text: 'The file has a header.' }] })
    await measureBaseline(e, id)
    const verified = await verify(e, id, undefined, { proofs: [{ criterionId: 'C1', kind: 'test', command: npm('test') }, { criterionId: 'C3', kind: 'test', command: npm('test', '--', 'header') }] })
    const whole = ['test', '--silent'], asked = [vi.mocked(e.verification.baseline).mock.calls[0]![0], calls[0]!]
    expect(asked.map(request => request.checks!.map(({ args }) => args))).toEqual([[whole, ['run', 'lint']], [whole, ['run', 'lint']]])
    expect(calls[0]!.proofs!.map(({ args }) => args)).toEqual([whole, ['test', '--', 'header']])
    // What was given stays written as it was, and the check that ran as a proof covers its repository.
    expect(loadSpec(e, id).record.proofs.map(proof => proof.command!.args)).toEqual([['test'], ['test', '--', 'header']])
    expect(verificationForAgent(verified.result)).toMatchObject({ uncoveredRepositories: ['docs'] })
  })

  it('registers with one verification of the whole the proofs that came with it, and none that did not pass', async () => {
    const command = { repositoryId: 'app', command: 'node', args: ['proof.js'] }
    let broken = true
    const e = env({ verify: vi.fn(async (request: VerificationRequest) => { calls.push(request); return { state: {}, result: result({ checks: [check({ key: 'C1', kind: 'proof', class: broken ? 'new' : 'passed' }), check({})] }) } }) })
    const id = building(e)
    expect(await verify(e, id, undefined, { proofs: [{ criterionId: 'C1', kind: 'test', command }] })).toMatchObject({ result: { status: 'failed' }, refused: [{ criterionId: 'C1' }] })
    expect(loadSpec(e, id).record.proofs).toEqual([])
    broken = false
    const verified = await verify(e, id, undefined, { proofs: [{ criterionId: 'C1', kind: 'test', command }] })
    expect(verified).toMatchObject({ result: { status: 'passed', deliverable: true }, refused: [], change: { record: { proofs: [{ criterionId: 'C1', passedOn: 'hash-1' }] } } })
    // Once each time: the proof and the project's checks together, and its result is the standing of the content.
    expect(calls.map(request => [request.only, request.proofs!.length, request.checks.length])).toEqual([[undefined, 1, 1], [undefined, 1, 1]])
    expect(readStoredVerification(e.projectHome, id).standing).toMatchObject({ candidateHash: 'hash-1', deliverable: true })
  })

  it('registers what passed when another criterion is changed or taken out while its proof runs, and says of that one that it shows something else', async () => {
    const command = { repositoryId: 'app', command: 'node', args: ['proof.js'] }, given = (criterionId: string) => ({ criterionId, kind: 'test' as const, command: { ...command, args: [`${criterionId}.js`] } })
    const e = env({ verify: vi.fn(async (request: VerificationRequest) => {
      changeSpec(PERSON, e, id, (record, at) => amend(amend(record, { change: 'changed', criterionId: 'C1', text: 'The Export button is above the list.', reason: 'They asked.', by: 'person' }, 'alone', at).record, { change: 'retired', criterionId: 'C2', reason: 'Not needed.', by: 'person' }, 'alone', at).record)
      return { state: {}, result: result({ checks: request.proofs!.map(proof => check({ key: proof.key!, kind: 'proof' })) }) }
    }) })
    const id: number = building(e, 'alone', { ...INTENT, criteria: ['There is an Export button.', 'It has an icon.', 'The file has a header.'].map(text => ({ text })) })
    const { refused, change } = await prove(e, id, ['C1', 'C2', 'C3'].map(given))
    expect(change!.record.proofs).toMatchObject([{ criterionId: 'C3' }])
    expect(refused.map(({ criterionId, error }) => [criterionId, error.message])).toEqual(['C1', 'C2'].map(criterion => [criterion, expect.stringContaining('changed or taken out while its proof ran')]))
  })

  it('cannot verify or prove by running before the Spec has a checkout', async () => {
    const e = env()
    const id = building(e)
    fs.rmSync(path.join(e.projectHome, 'specs', String(id), 'workspace.json'))
    expect(readSpecWorkspace(e.projectHome, id)).toBeUndefined()
    await expect(verify(e, id, undefined)).rejects.toMatchObject({ code: 'not-building' })
    await expect(prove(e, id, [{ criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'x', args: [] } }])).rejects.toMatchObject({ code: 'not-building' })
  })

  it('lets a failure of Specrails through as what it is', async () => {
    const e = env({ verify: vi.fn(async () => { throw new HarnessFailure('The verification ended without a result (exit 1).') }) })
    const id = building(e)
    await expect(verify(e, id, undefined)).rejects.toBeInstanceOf(HarnessFailure)
  })
})

// The same service against the real Core of this branch, through its command line.
const core = process.env.SPECRAILS_CORE_SOURCE_DIR
describe.skipIf(!core || !fs.existsSync(path.join(core ?? '', 'dist', 'agent-runtime', 'cli.js')))('building a Spec, with the real Core', () => {
  const previous = process.env.SPECRAILS_CORE_RUNTIME_PATH
  beforeEach(() => { process.env.SPECRAILS_CORE_RUNTIME_PATH = path.join(core!, 'dist', 'agent-runtime', 'index.js') })
  afterEach(() => { if (previous === undefined) delete process.env.SPECRAILS_CORE_RUNTIME_PATH; else process.env.SPECRAILS_CORE_RUNTIME_PATH = previous })

  it('proves, verifies and tells a failure of the change from one that was already there, leaving the checkout untouched', async () => {
    const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
    const files: Record<string, string> = { 'checks/old.js': "console.log(' FAIL  tests/old.test.js > old thing'); process.exit(1)\n", 'checks/value.js': "const ok = require('node:fs').readFileSync('value.txt', 'utf8').trim() === 'good'; if (!ok) console.log(' FAIL  tests/value.test.js > value'); process.exit(ok ? 0 : 1)\n",
      'tests/old.test.js': '//\n', 'tests/value.test.js': '//\n', 'value.txt': 'good\n' }
    for (const [file, content] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), content) }
    execFileSync('git', ['init', '-q', repo]); git('add', '-A'); git('commit', '-q', '-m', 'base')
    const node = (script: string): CheckCommand => ({ repositoryId: 'app', command: process.execPath, args: [script] })
    const e: BuildEnv = { ...env({}, [node('checks/old.js')]), verification: coreVerification }
    const id = building(e)
    writeSpecWorkspace(e.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: git('rev-parse', 'HEAD').trim(), branch: 'spec/1' }], createdAt: NOW })
    await measureBaseline(e, id)
    // The change breaks its own proof: refused, with the output that says why.
    fs.writeFileSync(path.join(repo, 'value.txt'), 'bad\n')
    const { refused: [refused] } = await prove(e, id, [{ criterionId: 'C1', kind: 'test', command: node('checks/value.js') }])
    expect(refused).toMatchObject({ criterionId: 'C1', error: { code: 'proof-mismatch' } })
    expect(String(refused!.error.details?.[0])).toContain('tests/value.test.js')
    fs.writeFileSync(path.join(repo, 'value.txt'), 'good\n')
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'the change\n')
    await prove(e, id, [{ criterionId: 'C1', kind: 'test', command: node('checks/value.js') }])
    const lines: string[] = []
    const verified = await verify(e, id, undefined, { onProgress: line => lines.push(line) })
    expect(verified.result).toMatchObject({ status: 'passed', deliverable: true, counts: { passed: 1, preexisting: 1, new: 0 } })
    expect(verified.result.checks.map(item => [item.kind, item.class])).toEqual([['proof', 'passed'], ['check', 'preexisting']])
    const state = await specState(e, id)
    expect(state.candidateHash).toBe(verified.result.candidateHash)
    expect(state.gaps.map(gap => gap.kind)).toEqual(['proof', 'review'])
    // Verifying again without changing anything runs nothing.
    expect((await verify(e, id, undefined)).result.reused).toBe(true)
    expect(git('status', '--porcelain').trim()).toBe('?? feature.txt')
    expect(fs.existsSync(path.join(repo, '.specrails'))).toBe(false)
  }, 120_000)

  it('tells the agent, as its own to put right, a clone of another repository left in the checkout', async () => {
    const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
    fs.mkdirSync(path.join(repo, 'checks'), { recursive: true })
    fs.writeFileSync(path.join(repo, 'checks', 'ok.js'), 'process.exit(0)\n')
    execFileSync('git', ['init', '-q', repo]); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base')
    const node = (script: string): CheckCommand => ({ repositoryId: 'app', command: process.execPath, args: [script] })
    const e: BuildEnv = { ...env({}, [node('checks/ok.js')]), verification: coreVerification }
    const id = building(e)
    writeSpecWorkspace(e.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: repo, baseSha: git(repo, 'rev-parse', 'HEAD').trim(), branch: 'spec/1' }], createdAt: NOW })
    await measureBaseline(e, id)
    // The agent clones another repository inside its checkout to read it.
    const other = path.join(repo, '.sources', 'other')
    fs.mkdirSync(other, { recursive: true })
    fs.writeFileSync(path.join(other, 'README.md'), 'other\n')
    execFileSync('git', ['init', '-q', other]); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'other')
    const refused = await prove(e, id, [{ criterionId: 'C1', kind: 'test', command: node('checks/ok.js') }]).catch(error => error)
    expect(refused).toMatchObject({ code: 'checkout-content' })
    expect(refused.message).toContain('Your checkout holds .sources/other')
    expect(refused.message).toContain('Move it out of the checkout')
    // Moved out, the same proof goes through.
    fs.rmSync(path.join(repo, '.sources'), { recursive: true, force: true })
    await prove(e, id, [{ criterionId: 'C1', kind: 'test', command: node('checks/ok.js') }])
  }, 120_000)
})
