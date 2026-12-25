import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OwnershipError } from '../../specs/domain/spec-ownership'
import { acceptCriteria, applyReaderPass, discardSpec, markDelivered, restoreSpec, saveSpec, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { mutateStore, readStore } from '../../specs/runtime/ticket-store'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { presentIntent } from './intent-service'
import { readRailState, resetRailState, writeRailState } from './rail-supervisor'
import { cancelJobs, DEFAULT_WAIT_MS, endHeard, runningJob, specJobs, startOrJoin } from './running-jobs'
import { readSpecWorkspace, readStoredVerification, writeSpecWorkspace, writeTakenBack } from './spec-workspace'
import { measureBaselineInBackground, personJoined, startBuild, takingTurn, type BuildStartDeps } from './start-build'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

let root: string
let env: BuildEnv
const REPOS = [{ id: 'app', name: 'App', isPrimary: true }, { id: 'api', name: 'Api', isPrimary: false }]
const prepared = (id: string, branch = 'spec/1-export') => ({ worktreePath: path.join(root, 'wt', id), branch, baseSha: id === 'app' ? 'a'.repeat(40) : null, initialSha: 'b'.repeat(40), integrationBranch: 'main' })
const deps = (over: Partial<BuildStartDeps> = {}): BuildStartDeps => ({ repositories: () => REPOS, prepare: vi.fn(async input => prepared(input.repositoryId, input.branch)), release: vi.fn(async () => undefined), ...over })
function savedSpec(repositoryIds?: string[]): number {
  const id = presentIntent(PERSON, env, { conversationId: 'conv-1' }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'C' }], ...(repositoryIds ? { repositoryIds } : {}) }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at))
  return id
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'start-build-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: vi.fn(), identify: vi.fn(async () => 'hash-0'), baseline: vi.fn(async () => ({ facts: { status: 'green' }, candidateHash: 'hash-0', planHash: 'p', state: { schemaVersion: 1 } })) } }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('starting to build a Spec', () => {
  it('cuts a checkout in the primary repository and marks the Spec as being built', async () => {
    const id = savedSpec()
    const d = deps()
    const started = await startBuild(PERSON, env, id, 'live', d, 'conv-1')
    expect(started).toMatchObject({ created: true, workspace: { repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt', 'app'), baseSha: 'a'.repeat(40), branch: 'spec/1-export', baseBranch: 'main' }] } })
    expect(d.prepare).toHaveBeenCalledTimes(1)
    expect(d.prepare).toHaveBeenCalledWith({ repositoryId: 'app', primary: true })
    expect(started.change.record).toMatchObject({ state: 'building', mode: 'live', conversationId: 'conv-1' })
    expect(readStore(env.ticketStorePath).tickets[String(id)]!.status).toBe('in_progress')
    expect(readSpecWorkspace(env.projectHome, id)).toEqual(started.workspace)
  })

  it('gives every repository of the Spec a checkout on the same branch', async () => {
    const id = savedSpec(['app', 'api'])
    const d = deps()
    const started = await startBuild(PERSON, env, id, 'alone', d)
    expect(started.workspace.repositories.map(repository => [repository.id, repository.branch, repository.baseSha])).toEqual([['app', 'spec/1-export', 'a'.repeat(40)], ['api', 'spec/1-export', 'b'.repeat(40)]])
    expect((d.prepare as ReturnType<typeof vi.fn>).mock.calls[1]![0]).toEqual({ repositoryId: 'api', primary: false, branch: 'spec/1-export' })
  })

  it('builds a Spec that names none in the only Git repository of a project whose primary one is a folder', async () => {
    const id = savedSpec()
    const d = deps({ repositories: () => [{ id: 'api', name: 'Api', isPrimary: false }] })
    await startBuild(PERSON, env, id, 'alone', d)
    expect(d.prepare).toHaveBeenCalledWith({ repositoryId: 'api', primary: false })
  })

  it('refuses, naming the Spec and the repositories, when several could hold the work and it names none', async () => {
    const id = savedSpec()
    const several = deps({ repositories: () => [{ id: 'api', name: 'Api', isPrimary: false }, { id: 'web', name: 'Web', isPrimary: false }] })
    await expect(startBuild(PERSON, env, id, 'alone', several)).rejects.toMatchObject({ code: 'no-repository', details: [String(id)], message: `Spec #${id} does not say which repositories it is built in: Api, Web.` })
    const none = deps({ repositories: () => [] })
    await expect(startBuild(PERSON, env, id, 'alone', none)).rejects.toMatchObject({ code: 'no-repository', details: [], message: 'This project has no Git repository to build in.' })
    expect(several.prepare).not.toHaveBeenCalled()
    expect(loadSpec(env, id).record.state).toBe('saved')
  })

  it('goes on in the same checkouts when it is started again, changing only who is present', async () => {
    const id = savedSpec()
    const d = deps()
    const first = await startBuild(PERSON, env, id, 'live', d, 'conv-1')
    const second = await startBuild(PERSON, env, id, 'alone', d)
    expect(second).toMatchObject({ created: false, workspace: first.workspace, change: { record: { state: 'building', mode: 'alone', conversationId: 'conv-1' } } })
    expect(d.prepare).toHaveBeenCalledTimes(1)
  })

  it('brings the files with keys as they are now to the checkouts it kept, not to the ones it has just cut', async () => {
    const id = savedSpec(), d = deps({ copyEnvFiles: vi.fn(async () => undefined) })
    const { workspace } = await startBuild(PERSON, env, id, 'live', d, 'conv-1')
    expect(d.copyEnvFiles).not.toHaveBeenCalled()
    await startBuild(PERSON, env, id, 'alone', d)
    expect((d.copyEnvFiles as ReturnType<typeof vi.fn>).mock.calls).toEqual([[workspace]])
  })

  it('mounts again, on the branches they had, the checkouts of a Spec that were taken off the disk, and goes on where its work was', async () => {
    const id = savedSpec(['app', 'api'])
    const d = deps({ remount: vi.fn(async input => ({ ...prepared(input.repositoryId, input.branch), worktreePath: path.join(root, 'again', input.repositoryId), excludes: ['.claude'] })) })
    const first = await startBuild(PERSON, env, id, 'alone', d)
    // Discarded, its checkouts taken off the disk a day later, then restored.
    changeSpec(PERSON, env, id, (record, at) => discardSpec(record, at))
    writeSpecWorkspace(env.projectHome, id, { ...first.workspace, released: { at: '2026-12-20T10:00:00.000Z', setAside: ['spec/1-export-set-aside-spec-1'] } })
    changeSpec(PERSON, env, id, (record, at) => restoreSpec(record, at))
    const again = await startBuild(PERSON, env, id, 'alone', d)
    expect(d.prepare).toHaveBeenCalledTimes(2)
    expect((d.remount as ReturnType<typeof vi.fn>).mock.calls.map(call => call[0])).toEqual([{ repositoryId: 'app', primary: true, branch: 'spec/1-export' }, { repositoryId: 'api', primary: false, branch: 'spec/1-export' }])
    // Where it started from stays: its diff and its comparisons still read only what the Spec changed.
    expect(again.workspace).toEqual({ createdAt: first.workspace.createdAt, repositories: first.workspace.repositories.map(repository => ({ ...repository, path: path.join(root, 'again', repository.id), excludes: ['.claude'] })) })
    expect(readSpecWorkspace(env.projectHome, id)).toEqual(again.workspace)
    expect(again).toMatchObject({ created: false, change: { record: { state: 'building', mode: 'alone' } } })
  })

  it('refuses a Spec whose checkouts are gone where they cannot be mounted again, and undoes a partial mount', async () => {
    const id = savedSpec(['app', 'api'])
    const first = await startBuild(PERSON, env, id, 'alone', deps())
    writeSpecWorkspace(env.projectHome, id, { ...first.workspace, released: { at: '2026-12-20T10:00:00.000Z' } })
    await expect(startBuild(PERSON, env, id, 'alone', deps())).rejects.toMatchObject({ code: 'invalid-state' })
    const d = deps({ remount: vi.fn(async input => { if (input.repositoryId === 'api') throw new Error('The branch spec/1-export is no longer in api.'); return prepared(input.repositoryId, input.branch) }) })
    await expect(startBuild(PERSON, env, id, 'alone', d)).rejects.toThrow('no longer in api')
    expect((d.release as ReturnType<typeof vi.fn>).mock.calls.map(call => call[0].repositoryId)).toEqual(['app'])
    expect(readSpecWorkspace(env.projectHome, id)?.released).toBeDefined()
  })

  it('mounts again only the folder that somebody deleted', async () => {
    const id = savedSpec(['app', 'api']), d = deps({ isThere: at => !at.endsWith(path.join('wt', 'api')), remount: vi.fn(async input => ({ ...prepared(input.repositoryId, input.branch), worktreePath: path.join(root, 'again', input.repositoryId) })) })
    const first = await startBuild(PERSON, env, id, 'live', d, 'conv-1'), again = await startBuild(PERSON, env, id, 'live', d)
    expect((d.remount as ReturnType<typeof vi.fn>).mock.calls.map(call => call[0].repositoryId)).toEqual(['api'])
    expect(again.workspace).toEqual({ ...first.workspace, repositories: [first.workspace.repositories[0], { ...first.workspace.repositories[1], path: path.join(root, 'again', 'api') }] })
  })

  it('starts from nothing when neither the folder nor its branch are there, unless something had been done', async () => {
    const id = savedSpec(), d = deps({ isThere: () => false, remount: vi.fn(async () => { throw new Error('The branch spec/1-export is no longer in app.') }) })
    await startBuild(PERSON, env, id, 'live', d, 'conv-1')
    expect(await startBuild(PERSON, env, id, 'live', d)).toMatchObject({ created: true, change: { record: { state: 'building' } } })
    expect(d.prepare).toHaveBeenCalledTimes(2)
    changeSpec(PERSON, env, id, record => ({ ...record, proofs: [{ criterionId: 'C1', kind: 'note', note: 'Open it.', registeredAt: record.createdAt }] }))
    await expect(startBuild(PERSON, env, id, 'live', d)).rejects.toThrow('no longer in app')
    expect(d.prepare).toHaveBeenCalledTimes(2)
  })

  it('does not go on in the checkouts of a start that was taken back, and says from when its own is', async () => {
    const id = savedSpec(), d = deps(), { workspace } = await startBuild(PERSON, env, id, 'live', d, 'conv-1')
    // Specrails closed after it was written down that they go, and before anything else of it was.
    changeSpec(PERSON, env, id, record => ({ ...record, state: 'saved' }))
    writeTakenBack(env.projectHome, workspace.repositories.map(checkout => ({ ...checkout, spec: id, since: workspace.createdAt })))
    env.now = () => '2030-01-01T10:00:00.000Z'
    ;(d.prepare as ReturnType<typeof vi.fn>).mockImplementation(async () => { env.now = () => '2030-01-01T10:00:09.000Z'; return prepared('app', 'spec/1-export-2') })
    // Asked for at ten: cutting it took nine seconds.
    expect(await startBuild(PERSON, env, id, 'live', d)).toMatchObject({ created: true, workspace: { createdAt: '2030-01-01T10:00:00.000Z', repositories: [{ branch: 'spec/1-export-2' }] } })
  })

  it('undoes the checkouts it made when a later one fails, and starts nothing', async () => {
    const id = savedSpec(['app', 'api'])
    const d = deps({ prepare: vi.fn(async input => { if (input.repositoryId === 'api') throw new Error('no commits'); return prepared(input.repositoryId) }) })
    await expect(startBuild(PERSON, env, id, 'alone', d)).rejects.toThrow('no commits')
    expect(d.release).toHaveBeenCalledTimes(1)
    expect((d.release as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ repositoryId: 'app' })
    expect(readSpecWorkspace(env.projectHome, id)).toBeUndefined()
    expect(loadSpec(env, id).record.state).toBe('saved')
  })

  it('refuses an Intent, a Spec that is over and a repository the project does not have', async () => {
    const intent = presentIntent(PERSON, env, { conversationId: 'conv-9' }, { title: 'T' }, 'agent').record.id
    await expect(startBuild(PERSON, env, intent, 'live', deps())).rejects.toMatchObject({ code: 'not-saved' })
    await expect(startBuild(PERSON, env, savedSpec(['web']), 'live', deps())).rejects.toMatchObject({ code: 'invalid-state' })
  })

  it('starts a Spec once when it is asked twice at the same time: the second one finds what the first one did', async () => {
    const id = savedSpec()
    let cut: () => void = () => {}
    const gate = new Promise<void>(resolve => { cut = resolve })
    const d = deps({ prepare: vi.fn(async input => { await gate; return prepared(input.repositoryId) }) })
    const opened: string[] = []
    const open = (record: SpecRecord): string | undefined => { if (record.state === 'building') return undefined; opened.push('conv-new'); return 'conv-new' }
    const both = [startBuild(PERSON, env, id, 'live', d, open), startBuild(PERSON, env, id, 'live', d, open)]
    expect(takingTurn(env, { spec: id })).toBe(true)
    cut()
    const [first, second] = await Promise.all(both)
    expect([first!.created, second!.created]).toEqual([true, false])
    expect(second!.workspace).toEqual(first!.workspace)
    expect(d.prepare).toHaveBeenCalledTimes(1)
    expect(opened).toEqual(['conv-new'])
    expect(second!.change.record.conversationId).toBe('conv-new')
    expect(takingTurn(env, { spec: id })).toBe(false)
  })

  it('leaves nothing behind when the Spec was discarded while its checkouts were cut, nor opens a conversation', async () => {
    const id = savedSpec(), open = vi.fn(() => 'conv-new')
    const d = deps({ prepare: vi.fn(async input => { changeSpec(PERSON, env, id, (record, at) => discardSpec(record, at)); return prepared(input.repositoryId) }) })
    await expect(startBuild(PERSON, env, id, 'alone', d, open)).rejects.toMatchObject({ code: 'invalid-state', message: 'The Spec is discarded.' })
    expect(d.release).toHaveBeenCalledTimes(1)
    expect(readSpecWorkspace(env.projectHome, id)).toBeUndefined()
    expect(open).not.toHaveBeenCalled()
  })

  it('keeps a baseline only when the content did not move while it was measured', async () => {
    const id = savedSpec()
    await startBuild(PERSON, env, id, 'alone', deps())
    await measureBaselineInBackground('p1', env, id)
    expect(readStoredVerification(env.projectHome, id).baseline).toEqual({ status: 'green' })
    const other = savedSpec()
    await startBuild(PERSON, env, other, 'alone', deps())
    env.verification.identify = vi.fn(async () => 'hash-moved')
    await measureBaselineInBackground('p1', env, other)
    expect(readStoredVerification(env.projectHome, other).baseline).toBeUndefined()
    // A baseline that cannot be measured costs only the comparison.
    env.verification.baseline = vi.fn(async () => { throw new Error('core is down') })
    const seen: unknown[] = []
    await measureBaselineInBackground('p1', env, other, error => seen.push(error))
    expect(seen).toHaveLength(1)
  })

  it('stops measuring the baseline of a Spec whose build is cut, like any other work of it', async () => {
    const id = savedSpec()
    await startBuild(PERSON, env, id, 'alone', deps())
    let cut: AbortSignal | undefined
    env.verification.baseline = vi.fn((_input, options) => new Promise<never>((_resolve, reject) => { cut = options?.signal; cut?.addEventListener('abort', () => reject(new Error('cut'))) }))
    const measured = measureBaselineInBackground('p1', env, id)
    await vi.waitFor(() => expect(cut).toBeDefined())
    expect(runningJob(`${specJobs('p1', id)}baseline`)).toBeDefined()
    cancelJobs(specJobs('p1', id), new Error('stopped'))
    await measured
    expect(cut!.aborted).toBe(true)
    expect(readStoredVerification(env.projectHome, id).baseline).toBeUndefined()
  })
})

describe('the person writes in a conversation whose Spec is built alone', () => {
  it('makes them present from then on, and changes nothing when they already were or nothing is being built', async () => {
    const id = savedSpec()
    expect(personJoined(env, 'conv-1')).toBeUndefined()
    await startBuild(PERSON, env, id, 'alone', deps(), 'conv-1')
    expect(personJoined(env, 'another-conversation')).toBeUndefined()
    expect(personJoined(env, 'conv-1')).toMatchObject({ record: { id, state: 'building', mode: 'live', conversationId: 'conv-1' } })
    expect(loadSpec(env, id).record.mode).toBe('live')
    expect(personJoined(env, 'conv-1')).toBeUndefined()
    // Alone again hands it back, in the same checkouts.
    expect((await startBuild(PERSON, env, id, 'alone', deps())).change.record).toMatchObject({ mode: 'alone', conversationId: 'conv-1' })
  })

  it('keeps when they wrote last in one that is being built, which goes back by that hour, and leaves to another one what it asked for', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-25T10:00:00.000Z') })
    try {
      const id = savedSpec(), left = (): string | undefined => readRailState(env, id)?.leftAt
      const alone = async (): Promise<void> => { await startBuild(PERSON, env, id, 'alone', deps(), 'conv-1'); resetRailState(env, id) }
      await alone()
      writeRailState(env, id, { ...readRailState(env, id)!, asks: { why: 'signin', of: 'claude', said: 'Login expired', since: '2026-12-25T09:00:00.000Z' } })
      personJoined(env, 'conv-1')
      expect([left(), readRailState(env, id)?.asks]).toEqual(['2026-12-25T10:00:00.000Z', undefined])
      vi.setSystemTime(Date.parse('2026-12-25T10:20:00.000Z'))
      personJoined(env, 'conv-1')
      expect(left()).toBe('2026-12-25T10:20:00.000Z')
      // One that is delivered stays with them.
      await alone()
      changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: 'spec/1-export', commit: 'c1' }, at))
      personJoined(env, 'conv-1')
      expect([loadSpec(env, id).record.mode, left()]).toEqual(['live', undefined])
    } finally { vi.useRealTimers() }
  })
})

describe('work that takes longer than a call', () => {
  it('answers with the result when the work ends in time, and joins it when called again', async () => {
    let finish: (value: string) => void = () => {}
    const work = vi.fn((job: { progress: (line: string) => void }) => new Promise<string>(resolve => { job.progress('running the suite'); finish = resolve }))
    const waiting = await startOrJoin('k1', work, 20)
    expect(waiting).toMatchObject({ running: true, lastLine: 'running the suite' })
    expect(runningJob('k1')).toBeDefined()
    const joined = startOrJoin('k1', work, 5_000)
    finish('done')
    expect(await joined).toEqual({ running: false, value: 'done' })
    expect(work).toHaveBeenCalledTimes(1)
    expect(runningJob('k1')).toBeUndefined()
    expect(DEFAULT_WAIT_MS).toBeLessThan(60_000)
  })

  it('gives its end to whoever was told that it goes on and calls when it is over, once, and not to a call that brings something else', async () => {
    let finish: (value: string) => void = () => {}
    const work = vi.fn(() => new Promise<string>(resolve => { finish = resolve })), told = (asked: string, waitMs = 5): ReturnType<typeof startOrJoin<string>> => startOrJoin('k3', work, waitMs, asked)
    const endedBetween = async (value: string, asked = 'proofs'): Promise<void> => { expect(await told(asked)).toMatchObject({ running: true }); finish(value); await vi.waitFor(() => expect(runningJob('k3')).toBeUndefined()) }
    await endedBetween('one')
    expect([await told(''), work.mock.calls.length]).toEqual([{ running: false, value: 'one' }, 1])
    // It was given once: from here on the same call asks for new work.
    await endedBetween('two')
    expect([await told('proofs'), work.mock.calls.length]).toEqual([{ running: false, value: 'two' }, 2])
    await endedBetween('three')
    expect([await told('other proofs'), work.mock.calls.length]).toEqual([expect.objectContaining({ running: true }), 4])
    finish('four')
    await vi.waitFor(() => expect(runningJob('k3')).toBeUndefined())
    // Whoever heard it in another way, or followed it without waiting, is owed nothing.
    endHeard('k3')
    expect([await told('', 0), work.mock.calls.length]).toEqual([expect.objectContaining({ running: true }), 5])
    finish('five')
    await vi.waitFor(() => expect(runningJob('k3')).toBeUndefined())
    expect([await told(''), work.mock.calls.length]).toEqual([expect.objectContaining({ running: true }), 6])
    cancelJobs('k3', new Error('stopped'))
    finish('six')
    await vi.waitFor(() => expect(runningJob('k3')).toBeUndefined())
    expect([await told(''), work.mock.calls.length]).toEqual([expect.objectContaining({ running: true }), 7])
    finish('seven')
  })

  it('hands a failure to whoever is waiting and forgets the work', async () => {
    await expect(startOrJoin('k2', async () => { throw new Error('boom') }, 1_000)).rejects.toThrow('boom')
    expect(runningJob('k2')).toBeUndefined()
  })
})

describe('in a project the person\'s computers share', () => {
  let ownership: FakeOwnership
  beforeEach(() => { ownership = new FakeOwnership(); env.ownership = ownership })

  it('takes the turn before it cuts anything, and builds the Spec as it is by then', async () => {
    const id = savedSpec()
    ownership.free.add(`#${id}`)
    // What the other computer had published: the Spec is now built in another repository.
    ownership.onClaim = () => { changeSpec(PERSON, env, id, record => ({ ...record, repositoryIds: ['api'] })) }
    const d = deps({ prepare: vi.fn(async input => { ownership.asked.push(`prepare ${input.repositoryId}`); return prepared(input.repositoryId) }) })
    await startBuild(PERSON, env, id, 'alone', d, 'conv-1')
    expect(ownership.asked.filter(line => line !== 'publish')).toEqual([`claim #${id}`, 'prepare api'])
  })

  it('refuses what needs no other computer before it asks for the turn, and what the turn brought after it', async () => {
    const over = savedSpec()
    changeSpec(PERSON, env, over, (record, at) => discardSpec(record, at))
    await expect(startBuild(PERSON, env, over, 'alone', deps())).rejects.toMatchObject({ code: 'invalid-state' })
    expect(ownership.asked).toEqual([])
    const id = savedSpec(), d = deps()
    ownership.onClaim = () => { changeSpec(PERSON, env, id, (record, at) => discardSpec(record, at)) }
    await expect(startBuild(PERSON, env, id, 'alone', d)).rejects.toMatchObject({ code: 'invalid-state', message: 'The Spec is discarded.' })
    expect(ownership.asked).toEqual([`claim #${id}`, `abandon #${id}`])
    expect(d.prepare).not.toHaveBeenCalled()
  })

  it('gives the turn back when the build could not start, and starts nothing without one', async () => {
    const id = savedSpec()
    await expect(startBuild(PERSON, env, id, 'alone', deps({ prepare: vi.fn(async () => { throw new Error('no space left') }) }))).rejects.toThrow('no space left')
    expect(ownership.asked).toEqual([`claim #${id}`, `abandon #${id}`])
    ownership.away.set(`#${id}`, 'MacBook')
    const d = deps()
    await expect(startBuild(PERSON, env, id, 'alone', d)).rejects.toMatchObject({ code: 'built-elsewhere', details: ['MacBook'] })
    expect(d.prepare).not.toHaveBeenCalled()
  })

  it('starts nothing when another computer took the Spec while its checkouts were being cut, and leaves none', async () => {
    const id = savedSpec(['app', 'api']), open = vi.fn(() => 'conv-new')
    const d = deps({ prepare: vi.fn(async input => { if (input.repositoryId === 'api') ownership.away.set(`#${id}`, 'MacBook'); return prepared(input.repositoryId) }) })
    await expect(startBuild(PERSON, env, id, 'alone', d, open)).rejects.toMatchObject({ code: 'built-elsewhere', details: ['MacBook'] })
    expect((d.release as ReturnType<typeof vi.fn>).mock.calls.map(call => call[0].repositoryId)).toEqual(['api', 'app'])
    expect(readSpecWorkspace(env.projectHome, id)).toBeUndefined()
    expect(open).not.toHaveBeenCalled()
    expect(loadSpec(env, id).record.state).toBe('saved')
    expect(ownership.asked).toContain(`abandon #${id}`)
  })

  it('leaves a checkout as another computer left it when that one took the Spec while it was mounted again', async () => {
    const id = savedSpec()
    const first = await startBuild(PERSON, env, id, 'alone', deps(), 'conv-1')
    const released = { ...first.workspace, released: { at: '2026-12-20T10:00:00.000Z' } }
    writeSpecWorkspace(env.projectHome, id, released)
    const d = deps({ remount: vi.fn(async input => { ownership.away.set(`#${id}`, 'MacBook'); writeSpecWorkspace(env.projectHome, id, { ...released, left: true }); return prepared(input.repositoryId, input.branch) }) })
    await expect(startBuild(PERSON, env, id, 'alone', d)).rejects.toMatchObject({ code: 'built-elsewhere' })
    expect(d.release).toHaveBeenCalledTimes(1)
    expect(readSpecWorkspace(env.projectHome, id)).toEqual({ ...released, left: true })
  })

  it('never builds the Spec that took this number while the turn was asked for, however many times it was asked', async () => {
    const id = savedSpec(), d = deps()
    let refusedOnce = false
    // The other computer had given the number to a Spec of its own: this one's moves to another, and says so once.
    ownership.onClaim = () => {
      if (refusedOnce) return
      refusedOnce = true
      changeSpec(PERSON, env, id, record => ({ ...record, title: 'Theirs' }))
      mutateStore(null, env.ticketStorePath, store => {
        const mine = store.tickets[String(id)]!
        store.tickets['99'] = { ...mine, id: 99 }
        store.tickets[String(id)] = { ...mine, created_at: '2026-01-01T00:00:00.000Z' }
      })
      throw new OwnershipError('renumbered', 'It is now #99.', ['99'])
    }
    const both = await Promise.allSettled([startBuild(PERSON, env, id, 'alone', d), startBuild(PERSON, env, id, 'alone', d)])
    expect(both).toMatchObject([1, 2].map(() => ({ status: 'rejected', reason: { code: 'renumbered', details: ['99'] } })))
    expect(d.prepare).not.toHaveBeenCalled()
    expect(loadSpec(env, id).record).toMatchObject({ title: 'Theirs', state: 'saved' })
  })

  it('goes on from what another computer delivered when nobody had the Spec, though its old checkout is still here', async () => {
    const id = savedSpec()
    const first = await startBuild(PERSON, env, id, 'alone', deps(), 'conv-1')
    // Discarded here, taken up, delivered and discarded again there, restored: nobody has it now.
    changeSpec(PERSON, env, id, (record, at) => ({ ...restoreSpec(discardSpec(markDelivered(record, { branch: 'spec/1-export', commit: 'sha-theirs' }, at), at), at) }))
    ownership.free.add(`#${id}`)
    const d = deps({ bringDelivered: vi.fn(async () => ({ baseSha: 'fork' })) })
    expect((await startBuild(PERSON, env, id, 'alone', d)).workspace).toEqual(first.workspace)
    expect(d.bringDelivered).toHaveBeenCalledWith({ repositoryId: 'app', primary: true, branch: 'spec/1-export', commits: ['sha-theirs'], checkout: first.workspace.repositories[0] })
    // It is this computer's now: starting it again only changes who is present.
    await startBuild(PERSON, env, id, 'live', d)
    expect(d.bringDelivered).toHaveBeenCalledTimes(1)
  })

  it('leaves the presence of a Spec another computer took as that one has it, when the person writes here', async () => {
    const id = savedSpec()
    await startBuild(PERSON, env, id, 'alone', deps(), 'conv-1')
    ownership.away.set(`#${id}`, 'MacBook')
    expect(personJoined(env, 'conv-1')).toBeUndefined()
    expect(loadSpec(env, id).record.mode).toBe('alone')
  })
})
