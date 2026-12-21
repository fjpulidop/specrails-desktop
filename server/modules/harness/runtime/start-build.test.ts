import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptCriteria, applyReaderPass, discardSpec, restoreSpec, saveSpec } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { readStore } from '../../specs/runtime/ticket-store'
import type { BuildEnv } from './build-service'
import { presentIntent } from './intent-service'
import { DEFAULT_WAIT_MS, runningJob, startOrJoin } from './running-jobs'
import { readSpecWorkspace, readStoredVerification, writeSpecWorkspace } from './spec-workspace'
import { measureBaselineInBackground, personJoined, startBuild, type BuildStartDeps } from './start-build'

let root: string
let env: BuildEnv
const REPOS = [{ id: 'app', name: 'App', isPrimary: true }, { id: 'api', name: 'Api', isPrimary: false }]
const prepared = (id: string, branch = 'spec/1-export') => ({ worktreePath: path.join(root, 'wt', id), branch, baseSha: id === 'app' ? 'a'.repeat(40) : null, initialSha: 'b'.repeat(40), integrationBranch: 'main' })
const deps = (over: Partial<BuildStartDeps> = {}): BuildStartDeps => ({ repositories: () => REPOS, prepare: vi.fn(async input => prepared(input.repositoryId, input.branch)), release: vi.fn(async () => undefined), ...over })
function savedSpec(repositoryIds?: string[]): number {
  const id = presentIntent(env, { conversationId: 'conv-1' }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'C' }], ...(repositoryIds ? { repositoryIds } : {}) }, 'person').record.id
  changeSpec(env, id, (record, at) => saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at))
  return id
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'start-build-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }),
    verification: { verify: vi.fn(), identify: vi.fn(async () => 'hash-0'), baseline: vi.fn(async () => ({ facts: { status: 'green' }, candidateHash: 'hash-0', planHash: 'p', state: { schemaVersion: 1 } })) } }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('starting to build a Spec', () => {
  it('cuts a checkout in the primary repository and marks the Spec as being built', async () => {
    const id = savedSpec()
    const d = deps()
    const started = await startBuild(env, id, 'live', d, 'conv-1')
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
    const started = await startBuild(env, id, 'alone', d)
    expect(started.workspace.repositories.map(repository => [repository.id, repository.branch, repository.baseSha])).toEqual([['app', 'spec/1-export', 'a'.repeat(40)], ['api', 'spec/1-export', 'b'.repeat(40)]])
    expect((d.prepare as ReturnType<typeof vi.fn>).mock.calls[1]![0]).toEqual({ repositoryId: 'api', primary: false, branch: 'spec/1-export' })
  })

  it('builds a Spec that names none in the only Git repository of a project whose primary one is a folder', async () => {
    const id = savedSpec()
    const d = deps({ repositories: () => [{ id: 'api', name: 'Api', isPrimary: false }] })
    await startBuild(env, id, 'alone', d)
    expect(d.prepare).toHaveBeenCalledWith({ repositoryId: 'api', primary: false })
  })

  it('refuses, naming the Spec and the repositories, when several could hold the work and it names none', async () => {
    const id = savedSpec()
    const several = deps({ repositories: () => [{ id: 'api', name: 'Api', isPrimary: false }, { id: 'web', name: 'Web', isPrimary: false }] })
    await expect(startBuild(env, id, 'alone', several)).rejects.toMatchObject({ code: 'no-repository', details: [String(id)], message: `Spec #${id} does not say which repositories it is built in: Api, Web.` })
    const none = deps({ repositories: () => [] })
    await expect(startBuild(env, id, 'alone', none)).rejects.toMatchObject({ code: 'no-repository', details: [], message: 'This project has no Git repository to build in.' })
    expect(several.prepare).not.toHaveBeenCalled()
    expect(loadSpec(env, id).record.state).toBe('saved')
  })

  it('goes on in the same checkouts when it is started again, changing only who is present', async () => {
    const id = savedSpec()
    const d = deps()
    const first = await startBuild(env, id, 'live', d, 'conv-1')
    const second = await startBuild(env, id, 'alone', d)
    expect(second).toMatchObject({ created: false, workspace: first.workspace, change: { record: { state: 'building', mode: 'alone', conversationId: 'conv-1' } } })
    expect(d.prepare).toHaveBeenCalledTimes(1)
  })

  it('mounts again, on the branches they had, the checkouts of a Spec that were taken off the disk, and goes on where its work was', async () => {
    const id = savedSpec(['app', 'api'])
    const d = deps({ remount: vi.fn(async input => ({ ...prepared(input.repositoryId, input.branch), worktreePath: path.join(root, 'again', input.repositoryId), excludes: ['.claude'] })) })
    const first = await startBuild(env, id, 'alone', d)
    // Discarded, its checkouts taken off the disk a day later, then restored.
    changeSpec(env, id, (record, at) => discardSpec(record, at))
    writeSpecWorkspace(env.projectHome, id, { ...first.workspace, released: { at: '2026-12-20T10:00:00.000Z', setAside: ['spec/1-export-set-aside-spec-1'] } })
    changeSpec(env, id, (record, at) => restoreSpec(record, at))
    const again = await startBuild(env, id, 'alone', d)
    expect(d.prepare).toHaveBeenCalledTimes(2)
    expect((d.remount as ReturnType<typeof vi.fn>).mock.calls.map(call => call[0])).toEqual([{ repositoryId: 'app', primary: true, branch: 'spec/1-export' }, { repositoryId: 'api', primary: false, branch: 'spec/1-export' }])
    // Where it started from stays: its diff and its comparisons still read only what the Spec changed.
    expect(again.workspace).toEqual({ createdAt: first.workspace.createdAt, repositories: first.workspace.repositories.map(repository => ({ ...repository, path: path.join(root, 'again', repository.id), excludes: ['.claude'] })) })
    expect(readSpecWorkspace(env.projectHome, id)).toEqual(again.workspace)
    expect(again).toMatchObject({ created: false, change: { record: { state: 'building', mode: 'alone' } } })
  })

  it('refuses a Spec whose checkouts are gone where they cannot be mounted again, and undoes a partial mount', async () => {
    const id = savedSpec(['app', 'api'])
    const first = await startBuild(env, id, 'alone', deps())
    writeSpecWorkspace(env.projectHome, id, { ...first.workspace, released: { at: '2026-12-20T10:00:00.000Z' } })
    await expect(startBuild(env, id, 'alone', deps())).rejects.toMatchObject({ code: 'invalid-state' })
    const d = deps({ remount: vi.fn(async input => { if (input.repositoryId === 'api') throw new Error('The branch spec/1-export is no longer in api.'); return prepared(input.repositoryId, input.branch) }) })
    await expect(startBuild(env, id, 'alone', d)).rejects.toThrow('no longer in api')
    expect((d.release as ReturnType<typeof vi.fn>).mock.calls.map(call => call[0].repositoryId)).toEqual(['app'])
    expect(readSpecWorkspace(env.projectHome, id)?.released).toBeDefined()
  })

  it('undoes the checkouts it made when a later one fails, and starts nothing', async () => {
    const id = savedSpec(['app', 'api'])
    const d = deps({ prepare: vi.fn(async input => { if (input.repositoryId === 'api') throw new Error('no commits'); return prepared(input.repositoryId) }) })
    await expect(startBuild(env, id, 'alone', d)).rejects.toThrow('no commits')
    expect(d.release).toHaveBeenCalledTimes(1)
    expect((d.release as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ repositoryId: 'app' })
    expect(readSpecWorkspace(env.projectHome, id)).toBeUndefined()
    expect(loadSpec(env, id).record.state).toBe('saved')
  })

  it('refuses an Intent, a Spec that is over and a repository the project does not have', async () => {
    const intent = presentIntent(env, { conversationId: 'conv-9' }, { title: 'T' }, 'agent').record.id
    await expect(startBuild(env, intent, 'live', deps())).rejects.toMatchObject({ code: 'not-saved' })
    await expect(startBuild(env, savedSpec(['web']), 'live', deps())).rejects.toMatchObject({ code: 'invalid-state' })
  })

  it('keeps a baseline only when the content did not move while it was measured', async () => {
    const id = savedSpec()
    await startBuild(env, id, 'alone', deps())
    await measureBaselineInBackground(env, id)
    expect(readStoredVerification(env.projectHome, id).baseline).toEqual({ status: 'green' })
    const other = savedSpec()
    await startBuild(env, other, 'alone', deps())
    env.verification.identify = vi.fn(async () => 'hash-moved')
    await measureBaselineInBackground(env, other)
    expect(readStoredVerification(env.projectHome, other).baseline).toBeUndefined()
    // A baseline that cannot be measured costs only the comparison.
    env.verification.baseline = vi.fn(async () => { throw new Error('core is down') })
    const seen: unknown[] = []
    await measureBaselineInBackground(env, other, error => seen.push(error))
    expect(seen).toHaveLength(1)
  })
})

describe('the person writes in a conversation whose Spec is built alone', () => {
  it('makes them present from then on, and changes nothing when they already were or nothing is being built', async () => {
    const id = savedSpec()
    expect(personJoined(env, 'conv-1')).toBeUndefined()
    await startBuild(env, id, 'alone', deps(), 'conv-1')
    expect(personJoined(env, 'another-conversation')).toBeUndefined()
    expect(personJoined(env, 'conv-1')).toMatchObject({ record: { id, state: 'building', mode: 'live', conversationId: 'conv-1' } })
    expect(loadSpec(env, id).record.mode).toBe('live')
    expect(personJoined(env, 'conv-1')).toBeUndefined()
    // Alone again hands it back, in the same checkouts.
    expect((await startBuild(env, id, 'alone', deps())).change.record).toMatchObject({ mode: 'alone', conversationId: 'conv-1' })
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

  it('hands a failure to whoever is waiting and forgets the work', async () => {
    await expect(startOrJoin('k2', async () => { throw new Error('boom') }, 1_000)).rejects.toThrow('boom')
    expect(runningJob('k2')).toBeUndefined()
  })
})
