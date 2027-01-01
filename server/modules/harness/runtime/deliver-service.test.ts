import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reviewMock = vi.fn(), besideMock = vi.fn(), told = vi.fn()
let baseMoved = false, criteriaSince: string[] = [], readAhead: string[] = [], isUntold = false
vi.mock('./review-service', () => ({ reviewSpec: (...args: unknown[]) => reviewMock(...args), reviewBeside: (...args: unknown[]) => besideMock(...args), baseMovedSinceReview: () => baseMoved, criteriaSinceReview: () => criteriaSince, hasReadLast: () => false,
  leftByReadAhead: (_env: unknown, _id: number, record: { findings: Array<{ id: string }> }) => record.findings.filter(finding => readAhead.includes(finding.id)), readAheadTold: () => { told(); readAhead = []; isUntold = false }, isUntold: () => isUntold }))

import { acceptCriteria, amend, applyReaderPass, applyReview, nextReview, openFindings, registerProof, saveSpec, startBuilding, undeliveredChanges, type ReviewInput, type SpecMode } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { readStore } from '../../specs/runtime/ticket-store'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import { decide, markFilledIn, proofsToRun, type BuildEnv } from './build-service'
import { deliverySummary } from '../domain/delivery-answer'
import { deliveryAnswer } from './build-input'
import { deliver, stop, takeBackDelivery, type DeliverDeps } from './deliver-service'
import { HarnessFailure } from './harness-failure'
import { presentIntent } from './intent-service'
import { resolveSpec } from './spec-merge'
import { writeSpecWorkspace } from './spec-workspace'
import type { VerificationRequest, VerificationResult } from '../domain/verification'
import { allAccepted, onlyAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'
import { unopenedParts } from './unopened-pull-requests'

let root: string, env: BuildEnv, content: string, failing: boolean
let reviews: Array<Pick<ReviewInput, 'findings' | 'closed'> & { summary?: string }>
const NOW = '2026-12-18T10:00:00.000Z'
const command = { repositoryId: 'app', command: 'npm', args: ['test'] }
const isOurs = async (): Promise<boolean> => true

function verification(): VerificationResult {
  const checks = [{ key: 'C1', kind: 'proof' as const, ...command, cwd: '.', class: failing ? 'new' as const : 'passed' as const, exitCode: failing ? 1 : 0, durationMs: 1, output: failing ? 'FAIL' : '' },
    { key: 'suite', kind: 'check' as const, ...command, cwd: '.', class: 'preexisting' as const, detail: 'Fails in exactly the same tests on the unchanged code.', exitCode: 1, durationMs: 1, output: '' }]
  return { apiVersion: 1, status: failing ? 'failed' : 'passed', deliverable: !failing, reused: false, scoped: false, candidateHash: content, planHash: 'p', receiptId: 'r', completedAt: NOW, checks,
    counts: { passed: failing ? 0 : 1, new: failing ? 1 : 0, preexisting: 1, flaky: 0, environment: 0, 'not-run': 0 }, summary: 's', fingerprint: 'f', repeats: failing ? 1 : 0 }
}
const deps = (over: Partial<DeliverDeps> = {}): DeliverDeps => ({ review: { host: {} as never, scope: 'proj', reviewer: { driver: 'claude', model: 'opus' } },
  commit: vi.fn(async () => ({ committed: true, clean: true, dirty: [] })), head: vi.fn(async () => `sha-${content}`),
  publish: vi.fn(async () => ({ state: 'pr-created' as const, prUrl: 'https://example.test/pr/1' })), push: vi.fn(async () => ({ state: 'pushed' as const })), describe: vi.fn(async () => undefined), ...over })

function building(mode: SpecMode = 'alone', proofs = true): number {
  const id = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Export customers', problem: 'P', outcome: 'The list can be exported as CSV.', criteria: [{ text: 'There is an Export button.' }, { text: 'It looks tidy.', kind: 'judgement' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => {
    let next = startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at), mode, at, 'conv-1')
    if (proofs) next = registerProof(registerProof(next, { criterionId: 'C1', kind: 'test', command }, at), { criterionId: 'C2', kind: 'note', note: 'Open the list: nothing overlaps.' }, at)
    return next
  })
  writeSpecWorkspace(env.projectHome, id, { repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: 'a'.repeat(40), branch: 'spec/1-export', baseBranch: 'main', excludes: ['.claude'] }], createdAt: NOW })
  return id
}

beforeEach(() => {
  baseMoved = false; criteriaSince = []; readAhead = []; isUntold = false
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'deliver-service-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  content = 'h1'; failing = false; reviews = []
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [command], setup: [] }), commands: allAccepted,
    verification: { identify: vi.fn(async () => content), baseline: vi.fn(), verify: vi.fn(async (_request: VerificationRequest) => ({ result: verification(), state: {} })) } }
  reviewMock.mockReset(); besideMock.mockReset(); told.mockReset()
  // The reviewer answers with the next scripted round, on the content as it is.
  reviewMock.mockImplementation(async (reviewEnv: BuildEnv, id: number) => {
    const script = reviews.shift() ?? { findings: [] }
    const { record } = loadSpec(reviewEnv, id)
    const change = changeSpec(PERSON, reviewEnv, id, (current, at) => { const applied = applyReview(current, { kind: record.reviews.length ? 'check' : 'full', candidateHash: content, summary: script.summary ?? 's', findings: script.findings, ...(script.closed ? { closed: script.closed } : {}) }, at); return { record: applied.record, value: applied.round } })
    isUntold = false
    return { change, round: change.value!, dropped: 0 }
  })
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })
const blocking = { blocking: true, about: 'proof' as const, ref: 'C1', text: 'The test never clicks the button.', file: 'src/export.test.ts' }

describe('delivering a Spec', () => {
  it('goes out when its pull request cannot be opened, and says why to its agent and to the person', async () => {
    const id = building(), publish = vi.fn(async () => ({ state: 'pushed' as const, reason: 'To get started with GitHub CLI, please run:  gh auth login' }))
    const outcome = await deliver(PERSON, env, id, deps({ publish }))
    expect(outcome).toMatchObject({ delivered: true, pullRequests: [{ repositoryId: 'app', branch: 'spec/1-export' }], notOpened: [{ branch: 'spec/1-export', why: 'signed-out' }] })
    expect(deliverySummary(deliveryAnswer(outcome))).toContain('Nobody is signed in to the GitHub CLI on this computer (gh auth login).')
    expect(unopenedParts(env, loadSpec(env, id).record)).toEqual([{ repositoryId: 'app', branch: 'spec/1-export', why: 'signed-out' }])
  })

  it('stops at the first thing that is missing, in order, and says exactly what', async () => {
    const bare = building('live', false)
    const d = deps()
    expect(await deliver(PERSON, env, bare, d)).toMatchObject({ delivered: false, step: 'proofs', why: 'no-proof', refs: ['C1', 'C2'] })
    expect(env.verification.verify).not.toHaveBeenCalled()
    changeSpec(PERSON, env, bare, (record, at) => amend(registerProof(registerProof(record, { criterionId: 'C1', kind: 'test', command }, at), { criterionId: 'C2', kind: 'note', note: 'Look.' }, at), { change: 'added', text: 'More.', reason: 'r', by: 'agent' }, 'live', at).record)
    expect(await deliver(PERSON, env, bare, d)).toMatchObject({ delivered: false, step: 'amendments', why: 'amendments', refs: ['A1'] })
    const id = building()
    failing = true
    const failed = await deliver(PERSON, env, id, d)
    expect(failed).toMatchObject({ delivered: false, step: 'verification', why: 'checks-fail', verification: { status: 'failed' } })
    expect(reviewMock).not.toHaveBeenCalled()
    failing = false
    reviews = [{ findings: [blocking, { blocking: false, about: 'defect', text: 'A typo.' }] }]
    const reviewed = await deliver(PERSON, env, id, d)
    expect(reviewed).toMatchObject({ delivered: false, step: 'review', why: 'findings', findings: [{ id: 'R1', blocking: true }] })
    expect(d.commit).not.toHaveBeenCalled()
  })

  it('does not go out with a proof that this computer does not run', async () => {
    const id = building(), d = deps()
    env = { ...env, commands: onlyAccepted() }
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: false, step: 'proofs', why: 'not-accepted', refs: ['C1'], reason: expect.stringContaining('written on another computer') })
    expect([env.verification.verify, d.commit].every(done => (done as ReturnType<typeof vi.fn>).mock.calls.length === 0)).toBe(true)
  })

  it('does not review again content the reviewer already refused', async () => {
    const id = building()
    reviews = [{ findings: [blocking] }]
    await deliver(PERSON, env, id, deps())
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'review', reason: expect.stringContaining('Nothing changed since') })
    expect(reviewMock).toHaveBeenCalledTimes(1)
  })

  it('reviews again the same content once the branch took its base in: the last review read other work', async () => {
    const id = building()
    reviews = [{ findings: [blocking] }, { findings: [], closed: ['R1'] }]
    await deliver(PERSON, env, id, deps())
    baseMoved = true
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: true, withOpenFindings: false })
    expect(reviewMock).toHaveBeenCalledTimes(2)
  })

  it('delivers once everything passes: a clean commit, a draft pull request and a description written from the Spec', async () => {
    const id = building()
    reviews = [{ findings: [blocking] }, { findings: [], closed: ['R1'] }]
    const d = deps()
    await deliver(PERSON, env, id, d)
    content = 'h2' // the agent corrected the proof
    const outcome = await deliver(PERSON, env, id, d)
    expect(outcome).toMatchObject({ delivered: true, withOpenFindings: false, unreviewedChanges: false, pullRequests: [{ repositoryId: 'app', branch: 'spec/1-export', prUrl: 'https://example.test/pr/1' }] })
    expect((d.commit as ReturnType<typeof vi.fn>).mock.calls[0]).toEqual([expect.objectContaining({ id: 'app', excludes: ['.claude'] }), `Export customers\n\nSpec ${id}`])
    expect((d.publish as ReturnType<typeof vi.fn>).mock.calls[0]!.slice(1)).toEqual(['Export customers', expect.stringContaining('**C1** There is an Export button. — test `npm test`')])
    if (!outcome.delivered) throw new Error('not delivered')
    expect(outcome.summary).toContain('The list can be exported as CSV.')
    expect(outcome.summary).toContain('### For you to judge\n\n- **C2** It looks tidy. — for you to look at: Open the list: nothing overlaps.')
    expect(outcome.summary).toContain('### Already failing before this change\n\n- `npm test`: Fails in exactly the same tests on the unchanged code.')
    expect(outcome.change.record).toMatchObject({ state: 'delivered', delivery: { prUrl: 'https://example.test/pr/1', candidateHash: 'h2', commits: ['sha-h2'], withOpenFindings: false } })
    expect(readStore(env.ticketStorePath).tickets[String(id)]!.status).toBe('on_review')
  })

  it('adds to the same pull request when it is delivered again', async () => {
    const id = building()
    const d = deps()
    await deliver(PERSON, env, id, d)
    content = 'h2' // the CI failed and the agent fixed it
    const again = await deliver(PERSON, env, id, d)
    expect(again).toMatchObject({ delivered: true, pullRequests: [{ prUrl: 'https://example.test/pr/1' }] })
    expect(d.publish).toHaveBeenCalledTimes(1)
    expect(d.push).toHaveBeenCalledTimes(1)
    expect(d.describe).toHaveBeenCalledWith(expect.objectContaining({ id: 'app' }), 'https://example.test/pr/1', expect.any(String))
    expect(loadSpec(env, id).record.delivery!.commits).toEqual(['sha-h1', 'sha-h2'])
    expect(loadSpec(env, id).record.reviews.map(round => round.kind)).toEqual(['full', 'check'])
  })

  it('delivers a Spec of a chain to the chain\'s pull request: its name, a text with every part, and the commit still the Spec\'s own', async () => {
    // The first Spec of the chain: no pull request yet, so it is opened under the chain's name.
    const first = building()
    const kept: string[] = []
    const opening = deps({ shared: () => ({ title: 'Milestone 1', body: own => `## #1 Export customers\n\n${own}`, pullRequests: [] }), keepSummary: summary => { kept.push(summary) } })
    const opened = await deliver(PERSON, env, first, opening)
    expect(opened).toMatchObject({ delivered: true, pullRequests: [{ repositoryId: 'app', prUrl: 'https://example.test/pr/1' }] })
    expect(opening.commit).toHaveBeenCalledWith(expect.objectContaining({ id: 'app' }), `Export customers\n\nSpec ${first}`)
    const [, title, body] = (opening.publish as ReturnType<typeof vi.fn>).mock.calls[0] as [unknown, string, string]
    expect(title).toBe('Milestone 1')
    expect(body).toMatch(/^## #1 Export customers\n\n/)
    // What the delivery answers, and what is kept for later, is the Spec's own part.
    expect(opened.delivered && opened.summary).toBe(kept[0])
    expect(kept[0]).not.toContain('## #1')
    // A later Spec of the chain: the pull request exists, so it is pushed to and its text written again whole.
    const second = building()
    content = 'h2'
    const joining = deps({ shared: () => ({ title: 'Milestone 1', body: own => `EARLIER PART\n\n---\n\n${own}`, pullRequests: [{ repositoryId: 'app', prUrl: 'https://example.test/pr/1' }] }) })
    const joined = await deliver(PERSON, env, second, joining)
    expect(joining.publish).not.toHaveBeenCalled()
    expect(joining.push).toHaveBeenCalledTimes(1)
    expect(joining.describe).toHaveBeenCalledWith(expect.objectContaining({ id: 'app' }), 'https://example.test/pr/1', expect.stringMatching(/^EARLIER PART\n\n---\n\n/))
    expect(joined).toMatchObject({ delivered: true, pullRequests: [{ repositoryId: 'app', branch: 'spec/1-export', prUrl: 'https://example.test/pr/1' }] })
    expect(loadSpec(env, second).record.delivery).toMatchObject({ prUrl: 'https://example.test/pr/1' })
  })

  it.each([['merged', 1], ['closed', 1], ['foreign', 1], ['open', 0], ['unknown', 0]] as const)('a pull request of its chain that is %s by now', async (state, opened) => {
    // Merged on the host a moment ago: this computer does not know it yet, and what is pushed there would never get in.
    const id = building(), theirs = 'https://example.test/pr/9'
    const d = deps({ shared: () => ({ title: 'Milestone 1', body: own => own, pullRequests: [{ repositoryId: 'app', prUrl: theirs }] }), pullRequest: vi.fn(async () => { if (state === 'unknown') throw new Error('offline'); return state }) })
    const outcome = await deliver(PERSON, env, id, d)
    expect(d.pullRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'app' }), theirs)
    expect([vi.mocked(d.publish).mock.calls.length, vi.mocked(d.push).mock.calls.length]).toEqual([opened, 1 - opened])
    expect(outcome).toMatchObject({ delivered: true, pullRequests: [{ prUrl: opened ? 'https://example.test/pr/1' : theirs }] })
  })

  it('inside a chain, undoes only the last delivery and leaves a pull request others are still in', async () => {
    const id = building()
    await deliver(PERSON, env, id, deps())
    const close = vi.fn(async () => undefined)
    await expect(takeBackDelivery(PERSON, env, id, 'Wrong.', { isOurs, close }, { allowed: false, keepPullRequests: new Set() })).rejects.toMatchObject({ code: 'invalid-state' })
    expect(loadSpec(env, id).record.state).toBe('delivered')
    const change = await takeBackDelivery(PERSON, env, id, 'Wrong.', { isOurs, close }, { allowed: true, keepPullRequests: new Set(['https://example.test/pr/1']) })
    expect(close).not.toHaveBeenCalled()
    expect(change.record).toMatchObject({ state: 'stopped', stop: { rule: 'person' } })
  })

  it('when the reviews run out: alone it goes out as a draft with the findings in sight; with the person present it is theirs to decide', async () => {
    const run = async (mode: SpecMode, accept = false) => {
      const id = building(mode)
      const d = deps()
      reviews = [{ findings: [blocking] }, { findings: [] }, { findings: [] }]
      let outcome = await deliver(PERSON, env, id, d)
      for (const next of ['h2', 'h3']) { content = next; outcome = await deliver(PERSON, env, id, d, accept ? { acceptOpenFindings: true } : {}) }
      return { id, outcome, d }
    }
    const alone = await run('alone')
    expect(alone.outcome).toMatchObject({ delivered: true, withOpenFindings: true })
    if (alone.outcome.delivered) expect(alone.outcome.summary).toContain('**Delivered with review findings that still block.**')
    expect(loadSpec(env, alone.id).record.delivery).toMatchObject({ withOpenFindings: true })
    content = 'h1'
    env.projectHome = path.join(root, 'home-live'); env.ticketStorePath = path.join(root, 'project', '.specrails', 'live.json')
    const live = await run('live')
    expect(live.outcome).toMatchObject({ delivered: false, step: 'review', why: 'no-reviews-left', forPerson: true, findings: [{ id: 'R1' }] })
    expect(live.d.commit).not.toHaveBeenCalled()
    // The person says it goes out as it is.
    expect(await deliver(PERSON, env, live.id, live.d, { acceptOpenFindings: true })).toMatchObject({ delivered: true, withOpenFindings: true })
  })

  it('with the findings the person was shown, goes out only while no other one blocks, also after a review of now and however it is built', async () => {
    for (const mode of ['live', 'alone'] as const) {
      content = 'h1'
      env.projectHome = path.join(root, `home-shown-${mode}`); env.ticketStorePath = path.join(root, 'project', '.specrails', `shown-${mode}.json`)
      const id = building(mode), d = deps(), go = (...acceptFindings: string[]) => deliver(PERSON, env, id, d, { byPerson: true, acceptFindings })
      reviews = [{ findings: [blocking] }, { findings: [{ ...blocking, text: 'Another one.' }] }, { findings: [] }]
      // Reviewed for the first time: what it finds was not among what they saw.
      expect(await go(), mode).toMatchObject({ delivered: false, step: 'review', findings: [{ id: 'R1' }] })
      expect(await go(), mode).toMatchObject({ delivered: false, step: 'review' })
      content = 'h2'
      const again = await go('R1')
      expect(again, mode).toMatchObject({ delivered: false, step: 'review' })
      content = 'h3'
      await go('R1')
      const open = openFindings(loadSpec(env, id).record, true).map(finding => finding.id)
      expect(open.length, mode).toBeGreaterThan(1)
      expect(await go('R1'), mode).toMatchObject({ delivered: false, step: 'review' })
      expect(d.commit).not.toHaveBeenCalled()
      expect(await go(...open), mode).toMatchObject({ delivered: true, withOpenFindings: true })
    }
  })

  it('after a delivery with findings still open, looks once more at what was put right, and the delivery says the truth', async () => {
    // One clock for everything: the delivery lands at the same instant as the review before it, as on a fast machine.
    env = { ...env, now: () => NOW }
    const id = building('alone')
    const d = deps()
    reviews = [{ findings: [blocking] }, { findings: [] }, { findings: [] }]
    await deliver(PERSON, env, id, d)
    for (const next of ['h2', 'h3']) { content = next; await deliver(PERSON, env, id, d) }
    expect(loadSpec(env, id).record.delivery).toMatchObject({ withOpenFindings: true, candidateHash: 'h3' })
    expect(undeliveredChanges(loadSpec(env, id).record, 'h3')).toBe(false)
    // The agent puts R1 right after the delivery: the content is not what went out, and one more check is due.
    content = 'h4'
    expect(undeliveredChanges(loadSpec(env, id).record, 'h4')).toBe(true)
    expect(nextReview(loadSpec(env, id).record)).toBe('check')
    reviews = [{ findings: [], closed: ['R1'] }]
    const again = await deliver(PERSON, env, id, d)
    expect(again).toMatchObject({ delivered: true, withOpenFindings: false })
    expect(reviewMock).toHaveBeenCalledTimes(4)
    expect(loadSpec(env, id).record.findings.find(finding => finding.id === 'R1')!.state).toBe('closed')
    // What went out is the content now: nothing is left to deliver. A later change would get its own check.
    expect(undeliveredChanges(loadSpec(env, id).record, 'h4')).toBe(false)
  })

  it('with the person present, stops once everything passes and waits for their word before anything is published', async () => {
    const id = building('live')
    const d = deps()
    const waiting = await deliver(PERSON, env, id, d)
    expect(waiting).toMatchObject({ delivered: false, step: 'confirmation', forPerson: true })
    expect(d.commit).not.toHaveBeenCalled()
    expect(reviewMock).toHaveBeenCalledTimes(1)
    // The person delivers: nothing is verified or reviewed again, it is published.
    const delivered = await deliver(PERSON, env, id, d, { byPerson: true })
    expect(delivered).toMatchObject({ delivered: true })
    expect(reviewMock).toHaveBeenCalledTimes(1)
    expect(d.publish).toHaveBeenCalledTimes(1)
  })

  it('with the person present, delivers once the agent passes on that they said yes, without reviewing again', async () => {
    const id = building('live')
    const d = deps()
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: false, step: 'confirmation' })
    expect(await deliver(PERSON, env, id, d, { personSaidYes: true })).toMatchObject({ delivered: true })
    expect(reviewMock).toHaveBeenCalledTimes(1)
    expect(d.publish).toHaveBeenCalledTimes(1)
  })

  it('takes the yes of the person only for the work they were asked about, and only with what they wrote then', async () => {
    const id = building('live')
    let wrote = ''
    const d = deps({ theirYes: vi.fn(words => words === wrote ? {} : { no: 'That is not something they wrote since they were asked.' }) }), yes = (words = 'yes, go') => deliver(PERSON, env, id, d, { personSaidYes: true, words })
    // A yes from before there was anything to say yes to.
    expect(await yes()).toMatchObject({ delivered: false, step: 'confirmation' })
    expect(d.theirYes).not.toHaveBeenCalled()
    expect(await yes()).toMatchObject({ delivered: false, step: 'confirmation', reason: expect.stringContaining('not something they wrote since') })
    expect(d.theirYes).toHaveBeenCalledWith('yes, go', expect.stringMatching(/^\d{4}-/))
    expect(await yes('')).toMatchObject({ delivered: false, step: 'confirmation', reason: expect.stringContaining('copy it in words') })
    expect(env.verification.verify).toHaveBeenCalledTimes(1)
    wrote = 'yes, go'
    content = 'h2' // the agent put a remark right meanwhile
    expect(await yes()).toMatchObject({ delivered: false, step: 'confirmation', reason: expect.stringContaining('not the one they were asked about') })
    expect(d.commit).not.toHaveBeenCalled()
    expect(await yes()).toMatchObject({ delivered: true })
  })

  it('takes the press that has its pull request put right as the yes to deliver it again, once, and only while they write nothing else', async () => {
    const id = building('live'), prUrl = 'https://github.com/acme/app/pull/1', said: string[] = [], wroteSince = vi.fn(() => false)
    const d = deps({ publish: vi.fn(async () => ({ state: 'pr-created' as const, prUrl })), theirYes: () => ({ no: 'Not theirs.' }), wroteSince }), press = (head: string) => resolveSpec(env, 'p1', id, { say: (_conversation, text) => { said.push(text) }, merge: async () => ({ merged: true }),
      read: async url => ({ url, number: 1, state: 'conflict', draft: true, headSha: head.repeat(40), base: 'main', failing: [] }) } as never)
    expect(await deliver(PERSON, env, id, d, { byPerson: true })).toMatchObject({ delivered: true })
    await vi.waitFor(() => expect(new Date().toISOString() > loadSpec(env, id).record.delivery!.deliveredAt).toBe(true))
    await press('f')
    expect(said[0]).toContain('already said yes')
    content = 'h2' // its agent took the base in and put the conflicts right
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: true })
    expect(d.push).toHaveBeenCalledTimes(1)
    // What it does after that waits for their word, as always.
    content = 'h3'
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: false, step: 'confirmation' })
    await press('e')
    wroteSince.mockReturnValue(true)
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: false, step: 'confirmation' })
    expect(d.push).toHaveBeenCalledTimes(1)
  })

  it('runs once the proofs that come with it, with everything else, and registers them', async () => {
    const id = building('alone', false), d = deps()
    const outcome = await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C1', kind: 'test', command, note: 'exports the list' }, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }] })
    expect(outcome).toMatchObject({ delivered: true })
    const runs = vi.mocked(env.verification.verify).mock.calls.map(([request]) => request)
    expect(runs.map(request => [request.only, request.checks.length, request.proofs!.map(proof => proof.key)])).toEqual([[undefined, 1, ['C1']]])
    expect(loadSpec(env, id).record.proofs).toMatchObject([{ criterionId: 'C1', passedOn: 'h1' }, { criterionId: 'C2' }])
    expect(outcome.delivered && outcome.summary).toContain('**C1** There is an Export button. — test `npm test`: exports the list')
  })

  it('still fails when a proof that comes with it does not pass, and says of which criterion', async () => {
    const id = building('alone', false), d = deps()
    failing = true
    const outcome = await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C1', kind: 'test', command }, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }] })
    expect(outcome).toMatchObject({ delivered: false, step: 'verification', refs: ['C1'], verification: { status: 'failed' } })
    expect(loadSpec(env, id).record.proofs.map(proof => proof.criterionId)).toEqual(['C2'])
    expect([reviewMock, d.commit].every(done => vi.mocked(done).mock.calls.length === 0)).toBe(true)
  })

  it.each([['preexisting', 'failed the same way before the work'], ['flaky', 'run again on the same content']] as const)('does not go out with a proof that is %s: the run lets the work through and shows nothing of the criterion', async (kind, why) => {
    const id = building('alone', false), d = deps(), note = { criterionId: 'C2', kind: 'note' as const, note: 'Open the list.' }
    vi.mocked(env.verification.verify).mockImplementationOnce(async () => ({ result: { ...verification(), checks: [{ ...verification().checks[0]!, class: kind }] }, state: {} }))
    const outcome = await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C1', kind: 'test', command }, note] })
    expect(outcome).toMatchObject({ delivered: false, step: 'proofs', refs: ['C1'], refusals: [{ criterionId: 'C1', error: { message: expect.stringContaining(why) } }] })
    expect([reviewMock, d.commit, d.publish].map(done => vi.mocked(done).mock.calls.length)).toEqual([0, 0, 0])
    expect(loadSpec(env, id).record.proofs.map(proof => proof.criterionId)).toEqual(['C2'])
    // The one that shows it is all that is asked for.
    expect(await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C1', kind: 'test', command: { ...command, args: ['run', 'export'] } }] })).toMatchObject({ delivered: true })
  })

  it('says nothing of a proof whose criterion was taken out while it ran', async () => {
    const id = building('alone', false), d = deps()
    changeSpec(PERSON, env, id, (record, at) => amend(record, { change: 'added', text: 'The file has a header.', reason: 'They asked.', by: 'person' }, 'alone', at).record)
    vi.mocked(env.verification.verify).mockImplementationOnce(async request => {
      changeSpec(PERSON, env, id, (record, at) => amend(record, { change: 'retired', criterionId: 'C3', reason: 'Not needed.', by: 'person' }, 'alone', at).record)
      return { result: { ...verification(), checks: request.proofs!.map(proof => ({ ...verification().checks[0]!, key: proof.key!, class: proof.key === 'C3' ? 'preexisting' as const : 'passed' as const })) }, state: {} }
    })
    expect(await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C1', kind: 'test', command }, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }, { criterionId: 'C3', kind: 'test', command: { ...command, args: ['run', 'header'] } }] })).toMatchObject({ delivered: true })
  })

  it('asks only for what is missing when the proofs that came are not enough: the ones that pass stay', async () => {
    const id = building('alone', false), d = deps()
    vi.mocked(env.verification.verify).mockImplementation(async request => ({ result: { ...verification(), scoped: request.only !== undefined }, state: {} }))
    const outcome = await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C1', kind: 'test', command }, { criterionId: 'C2', kind: 'test', command }] })
    expect(outcome).toMatchObject({ delivered: false, step: 'proofs', why: 'no-proof', refs: ['C2'], refusals: [{ criterionId: 'C2' }] })
    // Only the proof ran: the rest waits until nothing is missing.
    expect(vi.mocked(env.verification.verify).mock.calls.map(([request]) => request.only)).toEqual([['C1']])
    expect(loadSpec(env, id).record.proofs.map(proof => proof.criterionId)).toEqual(['C1'])
  })

  it('runs again what it was given and did not pass: only what changes has to be said again', async () => {
    const id = building('alone', false), d = deps()
    failing = true
    expect(await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C1', kind: 'test', command, note: 'exports the list' }, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }] })).toMatchObject({ delivered: false, step: 'verification', refs: ['C1'] })
    failing = false; content = 'h2'
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: true })
    expect(loadSpec(env, id).record.proofs.find(proof => proof.criterionId === 'C1')).toMatchObject({ note: 'exports the list', passedOn: 'h2' })
  })

  it('runs what it was told when the work began to be read: it is not said twice', async () => {
    const id = building('alone', false)
    proofsToRun(env, id, [{ criterionId: 'C1', kind: 'test', command }, { criterionId: 'C2', kind: 'note', note: 'Open the list.' }])
    expect(loadSpec(env, id).record.proofs).toEqual([])
    reviews = [{ findings: [] }]
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: true })
    expect(loadSpec(env, id).record.proofs.map(proof => proof.criterionId)).toEqual(['C1', 'C2'])
  })

  it('runs the last way it was given, and asks for it again once the criterion reads otherwise', async () => {
    const id = building('alone', false), d = deps(), given = (args: string[]) => ({ proofs: [{ criterionId: 'C1', kind: 'test' as const, command: { ...command, args } }, { criterionId: 'C2', kind: 'note' as const, note: 'Open the list.' }] })
    failing = true
    await deliver(PERSON, env, id, d, given(['run', 'unit']))
    await deliver(PERSON, env, id, d, given(['run', 'e2e']))
    await deliver(PERSON, env, id, d)
    expect(vi.mocked(env.verification.verify).mock.calls.map(([request]) => request.proofs![0]!.args)).toEqual([['run', 'unit'], ['run', 'e2e'], ['run', 'e2e']])
    failing = false
    changeSpec(PERSON, env, id, (record, at) => amend(record, { change: 'changed', criterionId: 'C1', text: 'The Export button is above the list.', reason: 'They asked.', by: 'person' }, 'alone', at).record)
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: false, step: 'proofs', refs: ['C1'] })
  })

  it('does not deliver past what was asked for while it was being checked: nothing shows it and nobody reviewed it', async () => {
    const id = building(), d = deps(), settle = vi.fn(), drop = vi.fn(), review = reviewMock.getMockImplementation()!
    const ask = (text: string): void => { changeSpec(PERSON, env, id, (record, at) => amend(record, { change: 'added', text, reason: 'They asked.', by: 'person' }, 'alone', at).record) }
    const everyProof = async (request: VerificationRequest): ReturnType<BuildEnv['verification']['verify']> => ({ result: { ...verification(), checks: request.proofs!.map(proof => ({ ...verification().checks[0]!, key: proof.key! })) }, state: {} })
    vi.mocked(env.verification.verify).mockImplementation(everyProof)
    besideMock.mockImplementationOnce(() => ({ settle, drop }))
    vi.mocked(env.verification.verify).mockImplementationOnce(async request => { ask('The file has a header.'); return everyProof(request) })
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: false, step: 'proofs', why: 'asked-since', refs: ['C3'], reason: expect.stringContaining('C3 was added or changed while this was being checked') })
    // Whoever was reading it stops: there is more to read.
    expect([settle, drop].map(done => done.mock.calls.length)).toEqual([0, 1])
    reviewMock.mockImplementationOnce(async (...args: unknown[]) => { ask('The file has the date.'); return review(...args) })
    expect(await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C3', kind: 'test', command }] })).toMatchObject({ delivered: false, step: 'proofs', refs: ['C4'] })
    expect([d.commit, d.publish].map(done => vi.mocked(done).mock.calls.length)).toEqual([0, 0])
    content = 'h2'
    expect(await deliver(PERSON, env, id, d, { proofs: [{ criterionId: 'C4', kind: 'test', command }] })).toMatchObject({ delivered: true })
  })

  it('has the same content reviewed again when what is asked for changed since it was', async () => {
    const id = building('live')
    await deliver(PERSON, env, id, deps())
    await deliver(PERSON, env, id, deps())
    expect(reviewMock).toHaveBeenCalledTimes(1)
    criteriaSince = ['C1']
    await deliver(PERSON, env, id, deps())
    expect(reviewMock).toHaveBeenCalledTimes(2)
  })

  it('has the review read while everything runs, and takes it when it counts', async () => {
    const id = building(), drop = vi.fn(), order: string[] = []
    vi.mocked(env.verification.verify).mockImplementation(async () => { order.push('verified'); return { result: verification(), state: {} } })
    besideMock.mockImplementation((_env, _id, _deps, candidate: { proofs: unknown[] }, running: Array<{ key?: string }>) => {
      order.push('reading')
      expect(candidate.proofs).toHaveLength(2)
      expect(running.map(item => item.key)).toEqual([undefined, 'C1'])
      return { settle: async () => { order.push('settled'); return reviewMock(env, id) }, drop }
    })
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: true })
    expect(order).toEqual(['reading', 'verified', 'settled'])
    expect(reviewMock).toHaveBeenCalledTimes(1)
    // It ends with the delivery, whatever became of it.
    expect(drop).toHaveBeenCalledTimes(1)
  })

  describe('when somebody read the work while it was still being tried', () => {
    const quick = { blocking: false, quick: true, about: 'defect' as const, text: 'A typo.', file: 'src/export.ts' }
    /** Its round is written, and nobody has been told what it left. */
    const wasRead = async (id: number, ...findings: Array<typeof blocking | typeof quick>): Promise<void> => { reviews = [{ findings }]; await reviewMock(env, id); reviewMock.mockClear(); readAhead = loadSpec(env, id).record.findings.map(finding => finding.id); isUntold = true }

    it.each(['alone', 'live'] as const)('%s, says at once what they left to put right, and runs and reads nothing on a work that is going to change', async mode => {
      const id = building(mode)
      await wasRead(id, quick)
      expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'review', why: 'remarks', remarks: [{ id: 'R1' }] })
      expect([told, besideMock, reviewMock, vi.mocked(env.verification.verify)].map(done => done.mock.calls.length)).toEqual([1, 0, 0, 0])
      // Put right: a check reads what changed, and it goes on.
      content = 'h2'; reviews = [{ findings: [], closed: ['R1'] }]
      expect(await deliver(PERSON, env, id, deps())).toMatchObject(mode === 'alone' ? { delivered: true } : { step: 'confirmation' })
      expect(loadSpec(env, id).record.reviews.map(round => round.kind)).toEqual(['full', 'check'])
    })

    it('says what blocks as what blocks, with the rest beside it', async () => {
      const id = building()
      await wasRead(id, blocking, quick)
      expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'review', why: 'findings', findings: [{ id: 'R1' }], remarks: [{ id: 'R2' }] })
    })

    it('says it with what fails, when they end while everything runs: both are put right in the same go', async () => {
      const id = building(), reading = wasRead(id, blocking, quick)
      failing = true
      vi.mocked(env.verification.verify).mockImplementation(async () => { await reading; return { result: verification(), state: {} } })
      const answer = await deliver(PERSON, env, id, deps(), { reading })
      expect(answer).toMatchObject({ delivered: false, step: 'verification', why: 'checks-fail', findings: [{ id: 'R1' }], remarks: [{ id: 'R2' }] })
      expect(deliverySummary(deliveryAnswer(answer))).toContain('put right with it what they left (findings, remarks)')
      expect(told).toHaveBeenCalledTimes(1)
    })

    it('says what the check finds still there when it could not be told before, and stops once for what takes a minute', async () => {
      const id = building()
      await wasRead(id, quick)
      // It was about something that changed since: it may have been put right.
      readAhead = []; content = 'h2'
      expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'review', why: 'remarks', remarks: [{ id: 'R1' }] })
      expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: true, remarks: [{ id: 'R1' }] })
    })

    it('goes out without another look when they left nothing and the work is the one they read', async () => {
      const id = building()
      await wasRead(id)
      expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: true, unreviewedChanges: false })
      expect(reviewMock).not.toHaveBeenCalled()
    })

    it('waits for them while they read, and starts no other reading meanwhile', async () => {
      const id = building(), order: string[] = []
      let end: () => void = () => undefined
      const reading = new Promise<void>(resolve => { end = resolve }).then(async () => { order.push('read'); await wasRead(id, quick) })
      vi.mocked(env.verification.verify).mockImplementation(async () => { order.push('verified'); setTimeout(() => end(), 5); return { result: verification(), state: {} } })
      expect(await deliver(PERSON, env, id, deps(), { reading })).toMatchObject({ step: 'review', why: 'remarks', remarks: [{ id: 'R1' }] })
      expect(order).toEqual(['verified', 'read'])
      expect([besideMock, reviewMock].map(done => done.mock.calls.length)).toEqual([0, 0])
    })

    it('has it reviewed as ever when their reading failed', async () => {
      const id = building(), reading = Promise.reject(new Error('no session'))
      reviews = [{ findings: [] }]
      expect(await deliver(PERSON, env, id, deps(), { reading })).toMatchObject({ delivered: true })
      expect(reviewMock).toHaveBeenCalledTimes(1)
    })

    it('does not stop for it when the person asks for the delivery', async () => {
      const id = building()
      await wasRead(id, quick)
      expect(await deliver(PERSON, env, id, deps(), { byPerson: true })).toMatchObject({ delivered: true, remarks: [{ id: 'R1' }] })
      expect(told).not.toHaveBeenCalled()
    })
  })

  it('reviews after the verification when the one read beside it does not count, and cuts it when something fails', async () => {
    const id = building(), drop = vi.fn(), settle = vi.fn(async () => undefined)
    besideMock.mockImplementation(() => ({ settle, drop }))
    failing = true
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'verification' })
    expect([settle, reviewMock, drop].map(done => vi.mocked(done).mock.calls.length)).toEqual([0, 0, 1])
    failing = false
    reviews = [{ findings: [blocking] }]
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'review', findings: [{ id: 'R1' }] })
    expect([settle, reviewMock, drop].map(done => vi.mocked(done).mock.calls.length)).toEqual([1, 1, 2])
    // One that cannot even be prepared says nothing here: the review that follows does.
    besideMock.mockImplementation(() => { throw new Error('no diff') })
    content = 'h2'
    reviews = [{ findings: [], closed: ['R1'] }]
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: true })
  })

  it('says why what it was already asked for is still open once it was put right, in the reviewer\'s words', async () => {
    const id = building()
    reviews = [{ findings: [blocking] }, { findings: [], summary: 'The test clicks the button now, and never looks at the file.' }]
    // The first time the finding says it all.
    expect(await deliver(PERSON, env, id, deps())).not.toHaveProperty('stillOpen')
    content = 'h2'
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'review', findings: [{ id: 'R1' }], stillOpen: 'The test clicks the button now, and never looks at the file.' })
  })

  it('hands over what the review left without blocking beside what blocks: it is put right in the same go', async () => {
    const id = building(), typo = { blocking: false, about: 'defect' as const, text: 'A typo.', file: 'src/export.ts' }
    reviews = [{ findings: [blocking, typo] }]
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'review', findings: [{ id: 'R1', blocking: true }], remarks: [{ id: 'R2', text: 'A typo.' }] })
    // Asked again with nothing changed: the same two.
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'review', findings: [{ id: 'R1' }], remarks: [{ id: 'R2' }] })
  })

  it('alone, stops once for what takes a minute to put right, and goes out with what was left after that', async () => {
    const id = building(), note = { blocking: false, about: 'defect' as const, text: 'A typo.', file: 'src/export.ts' }, publishing = deps()
    reviews = [{ findings: [{ ...note, quick: true }, { ...note, text: 'The list could be long one day.' }] }]
    expect(await deliver(PERSON, env, id, publishing)).toMatchObject({ delivered: false, step: 'review', why: 'remarks', remarks: [expect.objectContaining({ id: 'R1', quick: true })] })
    expect(publishing.publish).not.toHaveBeenCalled()
    // Nothing changed: whoever builds it leaves it as it is, and it is not held a second time.
    expect(await deliver(PERSON, env, id, publishing)).toMatchObject({ delivered: true, remarks: [{ id: 'R1' }, { id: 'R2' }] })
  })

  it('does not stop for them after a check, when the person asks for it, nor when nothing left takes a minute', async () => {
    const note = { blocking: false, quick: true, about: 'defect' as const, text: 'A typo.', file: 'src/export.ts' }
    const checked = building()
    reviews = [{ findings: [blocking] }, { findings: [note], closed: ['R1'] }]
    expect(await deliver(PERSON, env, checked, deps())).toMatchObject({ step: 'review', why: 'findings' })
    content = 'h2'
    expect(await deliver(PERSON, env, checked, deps())).toMatchObject({ delivered: true, remarks: [{ id: 'R2' }] })
    reviews = [{ findings: [note] }]; content = 'h1'
    expect(await deliver(PERSON, env, building(), deps(), { byPerson: true })).toMatchObject({ delivered: true })
    reviews = [{ findings: [{ ...note, quick: false }] }]
    expect(await deliver(PERSON, env, building(), deps())).toMatchObject({ delivered: true })
  })

  it('says what is still to be filled in before anybody sees it: with the question, with the delivery and in its text', async () => {
    const id = building('live'), empty = { text: 'The phone of the shop is empty (config/shop.json).', reason: 'Only they know it.', beforePublishing: true }
    decide(env, id, [empty])
    reviews = [{ findings: [] }]
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ step: 'confirmation', toFillIn: [{ id: 'D1' }] })
    const delivered = await deliver(PERSON, env, id, deps(), { byPerson: true })
    expect(delivered).toMatchObject({ delivered: true, toFillIn: [{ id: 'D1' }] })
    expect((delivered as { summary: string }).summary).toContain('### To fill in before it is published\n\n- **D1** The phone of the shop is empty')
    markFilledIn(PERSON, env, id, 'D1', true); content = 'h2'
    reviews = [{ findings: [] }]
    expect(await deliver(PERSON, env, id, deps(), { byPerson: true })).toMatchObject({ delivered: true, toFillIn: [] })
  })

  it('hands over what the review left without blocking: with the question, and with the delivery', async () => {
    const id = building('live'), typo = { blocking: false, about: 'defect' as const, text: 'A typo.', file: 'src/export.ts' }
    reviews = [{ findings: [typo] }]
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: false, step: 'confirmation', remarks: [{ id: 'R1', text: 'A typo.' }] })
    expect(await deliver(PERSON, env, id, deps(), { byPerson: true })).toMatchObject({ delivered: true, withOpenFindings: false, remarks: [{ id: 'R1', text: 'A typo.' }] })
  })

  it('delivers a repository that has no remote on its branch, committed, and publishes nothing', async () => {
    const id = building('rail')
    const d = { ...deps(), hasRemote: vi.fn(async () => false) }
    const outcome = await deliver(PERSON, env, id, d)
    expect(outcome).toMatchObject({ delivered: true, pullRequests: [{ local: true }] })
    expect(d.commit).toHaveBeenCalledTimes(1)
    expect(d.publish).not.toHaveBeenCalled()
    expect(loadSpec(env, id).record).toMatchObject({ state: 'delivered', delivery: { pullRequests: [{ local: true }] } })
  })

  it('takes a commit or a push that cannot be done as a failure of Specrails, and delivers nothing', async () => {
    const id = building()
    await expect(deliver(PERSON, env, id, deps({ commit: vi.fn(async () => ({ committed: false, clean: false, dirty: ['?? secret.env'], error: 'index audit failed' })) }))).rejects.toThrow(/could not be committed: index audit failed/)
    await expect(deliver(PERSON, env, id, deps({ publish: vi.fn(async () => ({ state: 'local-only' as const, reason: 'no remote' })) }))).rejects.toBeInstanceOf(HarnessFailure)
    expect(loadSpec(env, id).record.state).toBe('building')
  })

  it.each<[string, Partial<DeliverDeps>, HarnessFailure['needs']]>([
    ['nobody signs its commit', { commit: async () => ({ committed: false, clean: false, dirty: [], error: 'error: gpg failed to sign the data' }) }, { of: 'git', why: 'signin', said: 'error: gpg failed to sign the data' }],
    // A commit asks nobody for a network: that is the hook of the repository, and waiting changes nothing.
    ['a hook of its commit reaches nobody', { commit: async () => ({ committed: false, clean: false, dirty: [], error: 'connect: Connection refused' }) }, undefined],
    ['its branch reaches nobody', { publish: async () => ({ state: 'local-only', reason: 'fatal: Could not resolve host: github.com' }) }, { of: 'git', why: 'network', said: 'fatal: Could not resolve host: github.com' }],
    ['its branch is not taken', { publish: async () => ({ state: 'local-only', reason: '! [rejected] (non-fast-forward)' }) }, undefined],
    ['its pull request cannot be opened yet', { publish: async () => ({ state: 'pushed', reason: 'HTTP 503' }) }, { of: 'git', why: 'provider', said: 'HTTP 503' }],
  ])('says what it needs, if that comes back, when %s', async (_what, over, needs) => {
    const id = building()
    expect(await deliver(PERSON, env, id, deps(over)).catch(error => (error as HarnessFailure).needs)).toEqual(needs)
    expect(loadSpec(env, id).record.state).toBe('building')
  })

  it('gives back to its agent what its own repository does not let through, the first time and after', async () => {
    const id = building(), no = async () => ({ state: 'local-only' as const, isRefused: true as const, reason: '3 tests failed' })
    const refused = { delivered: false, step: 'delivery', reason: expect.stringContaining('3 tests failed') }
    expect(await deliver(PERSON, env, id, deps({ publish: no }))).toMatchObject(refused)
    expect(await deliver(PERSON, env, id, deps())).toMatchObject({ delivered: true })
    content = 'h2'
    expect(await deliver(PERSON, env, id, deps({ push: no }))).toMatchObject(refused)
  })

  it('lets a rail stop with its reason, and the person take a delivery back', async () => {
    const id = building()
    expect(stop(PERSON, env, id, { rule: 'personOnly', reason: 'The payment API key is missing.' }).record).toMatchObject({ state: 'stopped', stop: { rule: 'personOnly' } })
    changeSpec(PERSON, env, id, (record, at) => startBuilding(record, 'alone', at))
    await deliver(PERSON, env, id, deps())
    const close = vi.fn(async () => undefined)
    const undone = await takeBackDelivery(PERSON, env, id, 'Wrong branch.', { isOurs, close })
    expect(close).toHaveBeenCalledWith('https://example.test/pr/1')
    expect(undone.record).toMatchObject({ state: 'stopped', stop: { rule: 'person', reason: 'Wrong branch.' } })
    expect(undone.record.delivery).toBeUndefined()
    await expect(takeBackDelivery(PERSON, env, id, 'again', { isOurs, close })).rejects.toMatchObject({ code: 'invalid-state' })
  })

  it('delivers again to a new pull request when the one its record names is of another repository, and writes nothing there', async () => {
    const id = building()
    await deliver(PERSON, env, id, deps())
    content = 'h2'
    const d = deps({ pullRequest: vi.fn(async () => 'foreign' as const), describe: vi.fn(async () => undefined), publish: vi.fn(async () => ({ state: 'pr-created' as const, prUrl: 'https://example.test/pr/2' })) })
    expect(await deliver(PERSON, env, id, d)).toMatchObject({ delivered: true, pullRequests: [{ prUrl: 'https://example.test/pr/2' }] })
    expect(d.pullRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'app' }), 'https://example.test/pr/1')
    expect([d.push, d.describe].map(done => vi.mocked(done!).mock.calls.length)).toEqual([0, 0])
  })

  it('takes nothing back when one of its pull requests is of another repository: not even the others are closed', async () => {
    const id = building()
    writeSpecWorkspace(env.projectHome, id, { repositories: ['app', 'api'].map(repository => ({ id: repository, name: repository, path: path.join(root, repository), baseSha: 'a'.repeat(40), branch: 'spec/1-export' })), createdAt: NOW })
    await deliver(PERSON, env, id, deps({ publish: vi.fn(async checkout => ({ state: 'pr-created' as const, prUrl: `https://example.test/${checkout.id}` })) }))
    const close = vi.fn(async () => undefined), only = async (prUrl: string) => prUrl.endsWith('/app')
    await expect(takeBackDelivery(PERSON, env, id, 'Wrong.', { isOurs: only, close })).rejects.toMatchObject({ code: 'foreign-pull-request', details: ['https://example.test/api'] })
    expect(close).not.toHaveBeenCalled()
    expect(loadSpec(env, id).record.state).toBe('delivered')
  })
})

describe('in a project the person\'s computers share', () => {
  let ownership: FakeOwnership
  beforeEach(() => { ownership = new FakeOwnership() })
  const traced = (): DeliverDeps => {
    const plain = deps()
    return { ...plain, commit: vi.fn(async () => { ownership.asked.push('commit'); return { committed: true, clean: true, dirty: [] } }), publish: vi.fn(async () => { ownership.asked.push('push'); return { state: 'pr-created' as const, prUrl: 'https://example.test/pr/1' } }), keepSummary: () => { ownership.asked.push('summary') } }
  }

  it('makes sure the Spec is still this computer\'s right before anything leaves it, and tells the others once it is out', async () => {
    const id = building()
    env.ownership = ownership
    expect(await deliver(PERSON, env, id, traced())).toMatchObject({ delivered: true })
    // Asked again once it is committed: its hooks may have taken minutes.
    expect(ownership.asked).toEqual([`confirm #${id}`, 'commit', `confirm #${id}`, 'push', 'summary', 'publish'])
  })

  it('pushes nothing more once another computer takes it in the middle of a long delivery', async () => {
    const id = building(), d = traced()
    const checkouts = ['app', 'api'].map(repository => ({ id: repository, name: repository, path: path.join(root, repository), baseSha: 'a'.repeat(40), branch: 'spec/1-export' }))
    writeSpecWorkspace(env.projectHome, id, { repositories: checkouts, createdAt: NOW })
    env.ownership = ownership
    d.commit = vi.fn(async checkout => { if (checkout.id === 'api') ownership.onConfirm = () => { ownership.away.set(`#${id}`, 'MacBook') }; return { committed: true, clean: true, dirty: [] } })
    await expect(deliver(PERSON, env, id, d)).rejects.toMatchObject({ code: 'built-elsewhere', details: ['MacBook'] })
    expect((d.publish as ReturnType<typeof vi.fn>).mock.calls.map(call => call[0].id)).toEqual(['app'])
    expect(loadSpec(env, id).record.state).toBe('building')
  })

  it('commits and pushes nothing when it was taken over meanwhile', async () => {
    const id = building(), d = traced()
    env.ownership = ownership
    ownership.onConfirm = () => { ownership.away.set(`#${id}`, 'MacBook') }
    await expect(deliver(PERSON, env, id, d)).rejects.toMatchObject({ code: 'built-elsewhere', details: ['MacBook'] })
    expect(d.commit).not.toHaveBeenCalled()
    // Known to be another's from the start: not even verified.
    const verify = env.verification.verify as ReturnType<typeof vi.fn>
    verify.mockClear()
    await expect(deliver(PERSON, env, id, d)).rejects.toMatchObject({ code: 'built-elsewhere' })
    expect(verify).not.toHaveBeenCalled()
  })

  it('closes no pull request of a delivery another computer has', async () => {
    const id = building()
    await deliver(PERSON, env, id, deps())
    env.ownership = ownership
    ownership.onConfirm = () => { ownership.away.set(`#${id}`, 'MacBook') }
    const close = vi.fn(async () => undefined)
    await expect(takeBackDelivery(PERSON, env, id, 'Wrong.', { isOurs, close })).rejects.toMatchObject({ code: 'built-elsewhere' })
    expect(close).not.toHaveBeenCalled()
  })

  it('closes no further pull request of a delivery another computer takes while it is taken back', async () => {
    const id = building()
    const checkouts = ['app', 'api'].map(repository => ({ id: repository, name: repository, path: path.join(root, repository), baseSha: 'a'.repeat(40), branch: 'spec/1-export' }))
    writeSpecWorkspace(env.projectHome, id, { repositories: checkouts, createdAt: NOW })
    await deliver(PERSON, env, id, deps({ publish: vi.fn(async checkout => ({ state: 'pr-created' as const, prUrl: `https://example.test/${checkout.id}` })) }))
    env.ownership = ownership
    const close = vi.fn(async () => { ownership.onConfirm = () => { ownership.away.set(`#${id}`, 'MacBook') } })
    await expect(takeBackDelivery(PERSON, env, id, 'Wrong.', { isOurs, close })).rejects.toMatchObject({ code: 'built-elsewhere' })
    expect(close.mock.calls).toEqual([['https://example.test/app']])
  })

  it('stops where it is when it is cut', async () => {
    const id = building(), d = deps(), cut = new AbortController()
    d.head = vi.fn(async () => { cut.abort(new Error('taken over')); return 'sha' })
    const checkouts = ['app', 'api'].map(repository => ({ id: repository, name: repository, path: path.join(root, repository), baseSha: 'a'.repeat(40), branch: 'spec/1-export' }))
    writeSpecWorkspace(env.projectHome, id, { repositories: checkouts, createdAt: NOW })
    await expect(deliver(PERSON, env, id, d, { signal: cut.signal })).rejects.toThrow('taken over')
    expect(d.commit).toHaveBeenCalledTimes(1)
    expect(loadSpec(env, id).record.state).toBe('building')
  })
})
