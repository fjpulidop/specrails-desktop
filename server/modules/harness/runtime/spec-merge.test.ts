import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { acceptCriteria, applyReaderPass, closeSpec, markDelivered, saveSpec, SpecRecordError, type SpecDecision } from '../../specs/domain/spec-record'
import { specRecordDir } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import type { BranchMergeability, BranchMergeOutcome, BranchMergeState } from '../../delivery/runtime/branch-merge/branch-merge'
import type { PrMergeability, PrMergeOutcome, PrMergeState } from '../../delivery/runtime/pr-merge/pr-merge'
import { FakeOwnership } from '../__fixtures__/fake-ownership'
import type { BuildEnv } from './build-service'
import { createChain, launchChainByPerson } from './chain-service'
import { presentIntent } from './intent-service'
import { chainMergeView, closeMergedBy, combineMerge, mergeChain, mergeSpec, openChainPullRequest, openSpecPullRequest, resolveChain, resolveSpec, specMergeView, type MergePorts, type ResolvePorts } from './spec-merge'
import { readRailState } from './rail-supervisor'
import { writeSpecWorkspace } from './spec-workspace'
import { allAccepted } from '../../accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../specs/domain/spec-history'

let root: string, env: BuildEnv
const PR = (n: number) => `https://github.com/acme/app/pull/${n}`
const HEAD = (n: number) => String(n).repeat(40).slice(0, 40)

function spec(title: string): number {
  const id = presentIntent(PERSON, env, {}, { title, problem: 'P', outcome: 'O', criteria: [{ text: 'C' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at))
  return id
}
const deliver = (id: number, ...urls: string[]): void => {
  changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch: `feat/${id}`, ...(urls[0] ? { prUrl: urls[0] } : {}), pullRequests: urls.map((prUrl, index) => ({ repositoryId: `repo-${index}`, branch: `feat/${id}`, prUrl })), commit: `sha-${id}` }, at))
}
/** Its rail ended: delivered, and its checks pass. */
const finishRail = (id: number): void => { fs.writeFileSync(path.join(specRecordDir(env.projectHome, id), 'supervisor.json'), JSON.stringify({ started: true, finished: true, turnsSeen: 1, idleTurns: 0, told: {}, harnessFailures: 0, log: [] })) }

/** GitHub as the test says it stands: one state per pull request; merging moves a ready one to merged, unless told to refuse. */
function github(states: Record<string, PrMergeState>, refuse: Record<string, PrMergeOutcome> = {}, heads: Record<string, string> = {}) {
  const asked: string[] = []
  const ports: MergePorts = {
    read: async url => ({ url, number: Number(url.split('/').pop()), state: states[url] ?? 'unknown', draft: true, headSha: heads[url] ?? HEAD(Number(url.split('/').pop())), base: 'main', failing: states[url] === 'checks-failing' ? ['test'] : [] } satisfies PrMergeability),
    merge: async (url, head) => {
      asked.push(`${url}@${head}`)
      if (refuse[url]) return refuse[url]!
      states[url] = 'merged'
      return { merged: true }
    },
  }
  return { ports, asked, states }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-merge-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: async () => { throw new Error('none') }, baseline: async () => { throw new Error('none') }, identify: async () => 'c1' } } as unknown as BuildEnv
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('whether a Spec can be merged', () => {
  it('names the one reason that holds it the most, and is ready only when every pull request is', () => {
    const pr = (state: PrMergeState): PrMergeability => ({ url: state, number: 1, state, draft: false, headSha: null, base: 'main', failing: [] })
    expect(combineMerge([pr('ready'), pr('ready')]).state).toBe('ready')
    expect(combineMerge([pr('merged'), pr('ready')]).state).toBe('ready')
    expect(combineMerge([pr('merged'), pr('merged')]).state).toBe('merged')
    expect(combineMerge([pr('checks-pending'), pr('conflict')])).toMatchObject({ state: 'waiting', reason: 'conflict' })
    expect(combineMerge([pr('ready'), pr('needs-review')])).toMatchObject({ state: 'waiting', reason: 'needs-review' })
    expect(combineMerge([pr('closed'), pr('foreign'), pr('merged')])).toMatchObject({ state: 'waiting', reason: 'foreign' })
  })

  it('says what was left empty in it until the person gives it, and that does not hold it back', async () => {
    const id = spec('A'), { ports } = github({ [PR(1)]: 'ready' }), empty = { reason: 'Nobody has given one.', at: '', by: 'agent' as const, beforePublishing: true as const }
    deliver(id, PR(1))
    const decided = (...decisions: SpecDecision[]): void => { changeSpec(PERSON, env, id, record => ({ ...record, decisions })) }
    decided({ id: 'D1', text: 'The price goes with taxes.', reason: 'As the rest.', at: '', by: 'agent' }, { ...empty, id: 'D2', text: 'The address for returns is missing in config/shop.json.' })
    expect(await specMergeView(env, id, ports)).toMatchObject({ state: 'ready', toFillIn: [{ spec: id, id: 'D2', text: 'The address for returns is missing in config/shop.json.' }] })
    decided({ ...empty, id: 'D2', text: 'The address for returns is missing in config/shop.json.', filledIn: { at: '2026-01-01T00:00:00.000Z' } }, { ...empty, id: 'D3', text: 'The phone is missing.', replacedBy: 'D4' }, { id: 'D4', text: 'The page has no phone.', reason: 'They asked for it.', at: '', by: 'agent', replaces: ['D3'] })
    expect(await specMergeView(env, id, ports)).not.toHaveProperty('toFillIn')
  })

  it('offers nothing before delivery, without a pull request, or for a Spec of a chain', async () => {
    const { ports } = github({})
    const saved = spec('Saved')
    expect(await specMergeView(env, saved, ports)).toMatchObject({ state: 'none', reason: 'not-delivered' })
    const local = spec('Local only'); deliver(local)
    expect(await specMergeView(env, local, ports)).toMatchObject({ state: 'none', reason: 'no-pull-request' })
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second] })
    deliver(first, PR(7))
    expect(await specMergeView(env, first, ports)).toMatchObject({ state: 'none', reason: 'in-chain', chain: 'K1' })
    await expect(mergeSpec(env, first, ports)).rejects.toMatchObject({ code: 'not-mergeable' })
  })

  it('reads every pull request of the Spec from GitHub', async () => {
    const id = spec('Two repositories'); deliver(id, PR(1), PR(2))
    const { ports } = github({ [PR(1)]: 'ready', [PR(2)]: 'checks-pending' })
    expect(await specMergeView(env, id, ports)).toMatchObject({ state: 'waiting', reason: 'checks-pending', pullRequests: [{ url: PR(1), state: 'ready' }, { url: PR(2), state: 'checks-pending' }] })
  })
})

describe('merging a Spec', () => {
  it('merges each pull request at the head it read, and closes the Spec at once', async () => {
    const id = spec('Ready'); deliver(id, PR(1), PR(2))
    const gh = github({ [PR(1)]: 'ready', [PR(2)]: 'ready' })
    const result = await mergeSpec(env, id, gh.ports)
    expect(gh.asked).toEqual([`${PR(1)}@${HEAD(1)}`, `${PR(2)}@${HEAD(2)}`])
    expect(result).toMatchObject({ merged: [PR(1), PR(2)], queued: [], view: { state: 'merged' } })
    expect(result.refused).toBeUndefined()
    expect(result.changes.map(change => change.record.id)).toEqual([id])
    expect(loadSpec(env, id).record.state).toBe('closed')
  })

  it('refuses while one cannot be merged yet, and touches none', async () => {
    const id = spec('Waiting'); deliver(id, PR(1), PR(2))
    const gh = github({ [PR(1)]: 'ready', [PR(2)]: 'conflict' })
    const refusal = await mergeSpec(env, id, gh.ports).catch((error: SpecRecordError) => error)
    expect(refusal).toBeInstanceOf(SpecRecordError)
    expect(refusal).toMatchObject({ code: 'not-mergeable', details: ['conflict'] })
    expect(gh.asked).toEqual([])
    expect(loadSpec(env, id).record.state).toBe('delivered')
  })

  it('refuses one of another repository by name, and neither merges the others nor asks an agent about it', async () => {
    const id = spec('Not ours'); deliver(id, PR(1), PR(2))
    const gh = github({ [PR(1)]: 'ready', [PR(2)]: 'foreign' })
    await expect(mergeSpec(env, id, gh.ports)).rejects.toMatchObject({ code: 'foreign-pull-request', details: [PR(2)] })
    await expect(resolveSpec(env, 'p1', id, { ...gh.ports, say: () => { throw new Error('nothing to ask') } })).rejects.toMatchObject({ code: 'foreign-pull-request', details: [PR(2)] })
    expect(gh.asked).toEqual([])
    expect(loadSpec(env, id).record.state).toBe('delivered')
  })

  it('stops at the one GitHub refuses: what went in stays in, and the Spec stays delivered until all are', async () => {
    const id = spec('Half'); deliver(id, PR(1), PR(2), PR(3))
    const gh = github({ [PR(1)]: 'ready', [PR(2)]: 'ready', [PR(3)]: 'ready' }, { [PR(2)]: { merged: false, reason: 'failed', detail: 'base branch policy prohibits the merge' } })
    const result = await mergeSpec(env, id, gh.ports)
    expect(result).toMatchObject({ merged: [PR(1)], refused: { url: PR(2), reason: 'failed', detail: 'base branch policy prohibits the merge' }, view: { state: 'waiting', reason: 'blocked' } })
    expect(gh.asked).toHaveLength(2)
    expect(result.changes).toEqual([])
    expect(loadSpec(env, id).record.state).toBe('delivered')
    // Asked again once the repository lets it in: the merged one is not merged twice.
    gh.states[PR(2)] = 'ready'
    const again = await mergeSpec(env, id, github(gh.states).ports)
    expect(again.merged).toEqual([PR(2), PR(3)])
    expect(loadSpec(env, id).record.state).toBe('closed')
  })

  it('leaves to the supervisor a pull request a merge queue took', async () => {
    const id = spec('Queued'); deliver(id, PR(1))
    const result = await mergeSpec(env, id, github({ [PR(1)]: 'ready' }, { [PR(1)]: { merged: false, queued: true } }).ports)
    expect(result).toMatchObject({ merged: [], queued: [PR(1)], view: { state: 'waiting', reason: 'checking' } })
    expect(loadSpec(env, id).record.state).toBe('delivered')
  })
})

describe('merging a chain', () => {
  it('is offered once every Spec finished, merges the pull request they share and closes all of them', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second] })
    launchChainByPerson(PERSON, env, 'K1')
    deliver(first, PR(9)); finishRail(first)
    const gh = github({ [PR(9)]: 'ready' })
    expect(await chainMergeView(env, 'K1', gh.ports)).toMatchObject({ state: 'none', reason: 'chain-not-done', chain: 'K1' })
    await expect(mergeChain(env, 'K1', gh.ports)).rejects.toMatchObject({ code: 'not-mergeable' })
    deliver(second, PR(9)); finishRail(second)
    expect(await chainMergeView(env, 'K1', gh.ports)).toMatchObject({ state: 'ready', chain: 'K1', pullRequests: [{ url: PR(9) }] })
    const result = await mergeChain(env, 'K1', gh.ports)
    expect(gh.asked).toEqual([`${PR(9)}@${HEAD(9)}`])
    expect(result.changes.map(change => change.record.id).sort()).toEqual([first, second].sort())
    expect([loadSpec(env, first).record.state, loadSpec(env, second).record.state]).toEqual(['closed', 'closed'])
  })
})

describe('what stayed on a branch of this computer', () => {
  /** Git as the test says it stands: one state per branch; bringing in a ready one leaves it merged, unless told to refuse. */
  function here(states: Record<string, BranchMergeState>, refuse: Record<string, BranchMergeOutcome> = {}): { branches: NonNullable<MergePorts['branches']>; asked: string[] } {
    const asked: string[] = []
    return { asked, branches: {
      read: async ({ repositoryId, branch, base = 'main', commits }) => ({ repositoryId, repository: repositoryId, branch, base, state: states[branch] ?? 'unknown', headSha: commits.at(-1) ?? null, files: states[branch] === 'uncommitted' ? ['app.txt'] : [], command: `git merge ${branch}` } satisfies BranchMergeability),
      merge: async ({ repositoryId, branch, base, commits }) => { asked.push(`${repositoryId}:${branch}@${commits.join()} into ${base}`); if (refuse[branch]) return refuse[branch]!; states[branch] = 'merged'; return { merged: true } },
    } }
  }
  /** Delivered in a repository with no remote (`app`), and in the ones that have one, with their pull requests. */
  const stay = (id: number, branch: string, commit: string, ...urls: string[]): void => {
    writeSpecWorkspace(env.projectHome, id, { createdAt: 'then', repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: 'b', branch, baseBranch: 'trunk' }] })
    changeSpec(PERSON, env, id, (record, at) => markDelivered(record, { branch, pullRequests: [{ repositoryId: 'app', branch, local: true }, ...urls.map((prUrl, index) => ({ repositoryId: `repo-${index}`, branch, prUrl }))], commit }, at))
  }

  it('goes in with one press where it started from, exactly what was delivered, and the Spec is closed', async () => {
    const id = spec('No remote'); stay(id, 'feat/1', 'sha-1')
    const git = here({ 'feat/1': 'ready' }), ports = { ...github({}).ports, branches: git.branches }
    expect(await specMergeView(env, id, ports)).toMatchObject({ state: 'ready', pullRequests: [], branches: [{ branch: 'feat/1', base: 'trunk', headSha: 'sha-1' }] })
    const result = await mergeSpec(env, id, ports)
    expect(git.asked).toEqual(['app:feat/1@sha-1 into trunk'])
    expect(result).toMatchObject({ merged: ['feat/1'], view: { state: 'merged' } })
    expect(result.changes.map(change => change.record.id)).toEqual([id])
    expect(loadSpec(env, id).record.state).toBe('closed')
  })

  it.each(['conflict', 'undelivered', 'uncommitted', 'busy', 'gone', 'unknown'] as const)('waits when it cannot: %s', async reason => {
    const id = spec('No remote'); stay(id, 'feat/1', 'sha-1')
    const git = here({ 'feat/1': reason }), ports = { ...github({}).ports, branches: git.branches }
    expect(await specMergeView(env, id, ports)).toMatchObject({ state: 'waiting', reason, branches: [{ command: 'git merge feat/1' }] })
    await expect(mergeSpec(env, id, ports)).rejects.toMatchObject({ code: 'not-mergeable', details: [reason] })
    expect(git.asked).toEqual([])
  })

  it('says what Git refused at the last moment, and the Spec stays delivered', async () => {
    const id = spec('No remote'); stay(id, 'feat/1', 'sha-1')
    const ports = { ...github({}).ports, branches: here({ 'feat/1': 'ready' }, { 'feat/1': { merged: false, reason: 'uncommitted', detail: 'error: Your local changes would be overwritten' } }).branches }
    expect(await mergeSpec(env, id, ports)).toMatchObject({ merged: [], changes: [], view: { state: 'waiting', reason: 'uncommitted' }, refused: { url: 'feat/1', reason: 'uncommitted' } })
    expect(loadSpec(env, id).record.state).toBe('delivered')
  })

  it('goes in with the pull requests of the other repositories, and only with all of them is the Spec closed', async () => {
    const id = spec('Both'); stay(id, 'feat/1', 'sha-1', PR(1))
    const gh = github({ [PR(1)]: 'checks-pending' }), git = here({ 'feat/1': 'ready' }), ports = { ...gh.ports, branches: git.branches }
    expect(await specMergeView(env, id, ports)).toMatchObject({ state: 'waiting', reason: 'checks-pending' })
    await expect(mergeSpec(env, id, ports)).rejects.toMatchObject({ details: ['checks-pending'] })
    // Merged on GitHub alone, what stayed here is still not in.
    expect(closeMergedBy(env, new Set([PR(1)]))).toEqual([])
    gh.states[PR(1)] = 'ready'
    expect(await mergeSpec(env, id, ports)).toMatchObject({ merged: [PR(1), 'feat/1'], view: { state: 'merged' } })
    expect(loadSpec(env, id).record.state).toBe('closed')
  })

  it('goes in once for a chain, with what the last of its Specs delivered, and closes all of them', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second] })
    launchChainByPerson(PERSON, env, 'K1')
    stay(first, 'feat/1-2', 'sha-1'); finishRail(first)
    stay(second, 'feat/1-2', 'sha-2'); finishRail(second)
    const git = here({ 'feat/1-2': 'ready' }), ports = { ...github({}).ports, branches: git.branches }
    expect(await specMergeView(env, first, ports)).toMatchObject({ state: 'none', reason: 'in-chain' })
    expect(await chainMergeView(env, 'K1', ports)).toMatchObject({ state: 'ready', chain: 'K1', branches: [{ branch: 'feat/1-2', headSha: 'sha-2' }] })
    await mergeChain(env, 'K1', ports)
    expect(git.asked).toEqual(['app:feat/1-2@sha-2 into trunk'])
    expect([loadSpec(env, first).record.state, loadSpec(env, second).record.state]).toEqual(['closed', 'closed'])
  })

  it('has its conflicts resolved by its agent on that same branch, which is at it until it delivers again', async () => {
    const id = spec('Conflicted'); stay(id, 'feat/1', 'sha-1'); changeSpec(PERSON, env, id, record => ({ ...record, conversationId: 'conv-1' }))
    const said: string[] = [], ports: ResolvePorts = { ...github({}).ports, branches: here({ 'feat/1': 'conflict' }).branches, say: (_conversationId, text) => { said.push(text) } }
    expect(await specMergeView(env, id, ports)).toMatchObject({ reason: 'conflict', resolver: id })
    expect(await resolveSpec(env, 'p1', id, ports)).toMatchObject({ resolving: { reason: 'conflict', spec: id } })
    expect(said).toEqual([expect.stringMatching(/your branch feat\/1 with trunk[^]*with a merge \(never a rebase[^]*call deliver[^]*already said yes/)])
    expect(await specMergeView(env, id, ports)).toMatchObject({ resolving: { spec: id } })
    stay(id, 'feat/1', 'sha-2')
    expect((await specMergeView(env, id, ports)).resolving).toBeUndefined()
  })

  it('is of the computer that built it: from another one there is nothing to bring in, and it says which one that is', async () => {
    const id = spec('Theirs'); stay(id, 'feat/1', 'sha-1')
    const ownership = new FakeOwnership(), ports = { ...github({}).ports, branches: here({ 'feat/1': 'gone' }).branches }
    ownership.away.set(`#${id}`, 'MacBook'); ownership.delivered.add(`#${id}`); env.ownership = ownership
    expect(await specMergeView(env, id, ports)).toEqual({ state: 'none', reason: 'no-pull-request', pullRequests: [], elsewhere: 'MacBook' })
    await expect(mergeSpec(env, id, ports)).rejects.toMatchObject({ code: 'delivered-elsewhere', details: ['MacBook'] })
  })
})

describe('a pull request that could not be opened', () => {
  const push = (id: number, branch: string, at: string, commit = `sha-${id}`): void => {
    changeSpec(PERSON, env, id, record => markDelivered(record, { branch, commit, candidateHash: 'c', pullRequests: [{ repositoryId: 'app', branch }] } as never, at))
  }
  const opening = (answer: () => { prUrl?: string; reason?: string }) => {
    const gh = github({ [PR(1)]: 'ready' }), asked: Array<Record<string, unknown>> = []
    return { gh, asked, ports: { ...gh.ports, open: async part => { asked.push({ ...part }); return answer() } } as MergePorts }
  }

  it('holds the merge back, says why once it is known, and is opened without delivering again', async () => {
    const id = spec('Pushed'); push(id, 'feat/1', '2026-12-20T10:00:00.000Z')
    let reason: string | undefined = 'To get started with GitHub CLI, please run:  gh auth login'
    const { ports, asked } = opening(() => reason ? { reason } : { prUrl: PR(1) })
    // Delivered by a version that did not keep the reason.
    expect(await specMergeView(env, id, ports)).toMatchObject({ state: 'waiting', reason: 'not-opened', unopened: [{ repositoryId: 'app', branch: 'feat/1' }] })
    await expect(mergeSpec(env, id, ports)).rejects.toMatchObject({ code: 'not-mergeable' })
    expect((await openSpecPullRequest(env, id, ports)).view).toMatchObject({ reason: 'not-opened', unopened: [{ branch: 'feat/1', why: 'signed-out' }] })
    reason = undefined
    const { view, changes } = await openSpecPullRequest(env, id, ports)
    expect(view).toMatchObject({ state: 'ready', pullRequests: [{ url: PR(1) }] }); expect(view.unopened).toBeUndefined()
    expect(changes.map(change => change.record.delivery)).toMatchObject([{ prUrl: PR(1), deliveredAt: '2026-12-20T10:00:00.000Z', pullRequests: [{ repositoryId: 'app', branch: 'feat/1', prUrl: PR(1) }] }])
    expect(asked[0]).toMatchObject({ repositoryId: 'app', branch: 'feat/1', title: 'Pushed' })
    // There is nothing left to open.
    await openSpecPullRequest(env, id, ports); expect(asked).toHaveLength(2)
  })

  it('is one for a chain, under its name, and every Spec of it says which', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'Shop', specs: [first, second] }); launchChainByPerson(PERSON, env, 'K1')
    push(first, 'feat/1-2', '2026-12-20T10:00:00.000Z'); finishRail(first); push(second, 'feat/1-2', '2026-12-20T11:00:00.000Z'); finishRail(second)
    const { ports, asked } = opening(() => ({ prUrl: PR(1) }))
    expect(await chainMergeView(env, 'K1', ports)).toMatchObject({ reason: 'not-opened', unopened: [{ branch: 'feat/1-2' }] })
    expect((await openChainPullRequest(env, 'K1', ports)).changes.map(change => change.record.id)).toEqual([first, second])
    expect(asked).toMatchObject([{ title: 'Shop', body: expect.stringMatching(/Second/) }])
    await mergeChain(env, 'K1', ports)
    expect([loadSpec(env, first).record.state, loadSpec(env, second).record.state]).toEqual(['closed', 'closed'])
  })

  it('of an earlier Spec of a chain is the one a later Spec opened from the same branch, also when that one closed by itself', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'Shop', specs: [first, second] }); launchChainByPerson(PERSON, env, 'K1')
    push(first, 'feat/1-2', '2026-12-20T10:00:00.000Z'); finishRail(first)
    changeSpec(PERSON, env, second, record => markDelivered(record, { branch: 'feat/1-2', prUrl: PR(1), commit: 'c', candidateHash: 'c', pullRequests: [{ repositoryId: 'app', branch: 'feat/1-2', prUrl: PR(1) }] } as never, '2026-12-20T11:00:00.000Z')); finishRail(second)
    const { ports } = opening(() => ({}))
    expect(await chainMergeView(env, 'K1', ports)).toMatchObject({ state: 'ready', pullRequests: [{ url: PR(1) }] })
    changeSpec(PERSON, env, second, (record, at) => closeSpec(record, at))
    expect(closeMergedBy(env, new Set([PR(1)])).map(change => change.record.id)).toEqual([first])
    expect(loadSpec(env, first).record.delivery?.prUrl).toBe(PR(1))
  })

  it('does not lend one that was opened before its own work was delivered', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'Shop', specs: [first, second] }); launchChainByPerson(PERSON, env, 'K1')
    changeSpec(PERSON, env, first, record => markDelivered(record, { branch: 'feat/1-2', prUrl: PR(1), commit: 'c', candidateHash: 'c', pullRequests: [{ repositoryId: 'app', branch: 'feat/1-2', prUrl: PR(1) }] } as never, '2026-12-20T10:00:00.000Z'))
    push(second, 'feat/1-2', '2026-12-20T11:00:00.000Z')
    expect(closeMergedBy(env, new Set([PR(1)])).map(change => change.record.id)).toEqual([first])
    expect(loadSpec(env, second).record.state).toBe('delivered')
  })
})

describe('closeMergedBy', () => {
  it('closes only the delivered Specs whose every pull request went in', () => {
    const all = spec('All in'), part = spec('Part in'), other = spec('Other')
    deliver(all, PR(1)); deliver(part, PR(1), PR(2)); deliver(other, PR(3))
    expect(closeMergedBy(env, new Set([PR(1)])).map(change => change.record.id)).toEqual([all])
    expect(closeMergedBy(env, new Set())).toEqual([])
    expect([loadSpec(env, part).record.state, loadSpec(env, other).record.state]).toEqual(['delivered', 'delivered'])
  })
})

describe('asking the agent to put a delivery right', () => {
  const ask = (states: Record<string, PrMergeState>, heads: Record<string, string> = {}, busy = false) => {
    const said: Array<{ conversationId: string; text: string; key: string }> = []
    let now = Date.parse('2026-12-20T00:00:00.000Z')
    const gh = github(states, {}, heads)
    const ports: ResolvePorts = { ...gh.ports, busy: () => busy, now: () => new Date(now), say: (conversationId, text, key) => { said.push({ conversationId, text, key }) } }
    return { ports, said, later: (ms: number) => { now += ms } }
  }
  const withConversation = (id: number, conversationId: string): void => { changeSpec(PERSON, env, id, record => ({ ...record, conversationId })) }

  it('names whose agent can put right a conflict, failing checks or a branch behind, and nobody for what the repository asks', async () => {
    const id = spec('Conflicted'); deliver(id, PR(1)); withConversation(id, 'conv-1')
    for (const state of ['conflict', 'checks-failing', 'behind'] as const) expect(await specMergeView(env, id, ask({ [PR(1)]: state }).ports)).toMatchObject({ state: 'waiting', reason: state, resolver: id })
    for (const state of ['needs-review', 'blocked', 'checks-pending'] as const) expect((await specMergeView(env, id, ask({ [PR(1)]: state }).ports)).resolver).toBeUndefined()
    await expect(resolveSpec(env, 'p1', id, ask({ [PR(1)]: 'needs-review' }).ports)).rejects.toMatchObject({ code: 'not-mergeable' })
    // A delivery with no conversation has no agent to ask.
    const orphan = spec('Orphan'); deliver(orphan, PR(2))
    expect((await specMergeView(env, orphan, ask({ [PR(2)]: 'conflict' }).ports)).resolver).toBeUndefined()
    // Neither has one whose conversation another computer has now: here nothing can be said in it.
    const { ports, said } = ask({ [PR(1)]: 'conflict' }), gone: ResolvePorts = { ...ports, away: conversationId => conversationId === 'conv-1' }
    expect((await specMergeView(env, id, gone)).resolver).toBeUndefined()
    await expect(resolveSpec(env, 'p1', id, gone)).rejects.toMatchObject({ code: 'not-mergeable' })
    expect(said).toEqual([])
  })

  it('asks it once, in its own conversation, with what to do and the yes to deliver again; it is at it until the pull request moves', async () => {
    const id = spec('Conflicted'); deliver(id, PR(1)); withConversation(id, 'conv-1')
    const { ports, said, later } = ask({ [PR(1)]: 'conflict' })
    // Pressed twice at once, too.
    for (const view of await Promise.all([resolveSpec(env, 'p1', id, ports), resolveSpec(env, 'p1', id, ports)])) expect(view).toMatchObject({ resolving: { reason: 'conflict', spec: id } })
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ conversationId: 'conv-1', key: `resolve:p1:${id}:conflict:${HEAD(1)}:2026-12-20T00:00:00.000Z` })
    expect(said[0]!.text).toContain(PR(1))
    expect(said[0]!.text).toContain('with a merge (never a rebase')
    expect(said[0]!.text).toContain('call deliver')
    expect(said[0]!.text).toContain('already said yes')
    // Asked again while it is at it: not asked twice.
    expect(await resolveSpec(env, 'p1', id, ports)).toMatchObject({ resolving: { spec: id } })
    expect(said).toHaveLength(1)
    // The supervisor watches what it delivers next, and the automatic wake knows it was asked.
    expect(readRailState(env, id)).toMatchObject({ resolving: { reason: 'conflict', head: HEAD(1) }, conflictFor: HEAD(1), finished: false, log: [{ code: 'woken-conflict', detail: 'Asked by the person (conflict).' }] })
    expect((await specMergeView(env, id, ports)).resolving).toEqual({ reason: 'conflict', spec: id })
    // Its turn ended long ago and nothing moved: it can be asked again, and it is told again.
    later(21 * 60 * 1000)
    expect((await specMergeView(env, id, ports)).resolving).toBeUndefined()
    await resolveSpec(env, 'p1', id, ports)
    expect(new Set(said.map(({ key }) => key)).size).toBe(2)
    // It pushed: whatever holds it now is the new head's, not the old ask.
    const pushed = ask({ [PR(1)]: 'checks-failing' }, { [PR(1)]: 'f'.repeat(40) })
    expect((await specMergeView(env, id, pushed.ports)).resolving).toBeUndefined()
  })

  it('keeps it at it while its turn runs, however long', async () => {
    const id = spec('Slow'); deliver(id, PR(1)); withConversation(id, 'conv-1')
    const quick = ask({ [PR(1)]: 'checks-failing' })
    await resolveSpec(env, 'p1', id, quick.ports)
    expect(quick.said[0]!.text).toContain('Failing: test.')
    const busy = ask({ [PR(1)]: 'checks-failing' }, {}, true)
    busy.later(3 * 60 * 60 * 1000)
    expect((await specMergeView(env, id, busy.ports)).resolving).toEqual({ reason: 'checks-failing', spec: id })
  })

  it('asks the agent of the chain\'s Spec that delivered last to put the shared pull request right', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second] })
    launchChainByPerson(PERSON, env, 'K1')
    withConversation(first, 'conv-first'); withConversation(second, 'conv-second')
    deliver(first, PR(9)); finishRail(first)
    deliver(second, PR(9)); finishRail(second)
    const { ports, said } = ask({ [PR(9)]: 'behind' })
    expect(await chainMergeView(env, 'K1', ports)).toMatchObject({ state: 'waiting', reason: 'behind', resolver: second, chain: 'K1' })
    expect(await resolveChain(env, 'p1', 'K1', ports)).toMatchObject({ resolving: { reason: 'behind', spec: second } })
    expect(said.map(item => item.conversationId)).toEqual(['conv-second'])
    expect(said[0]!.text).toContain('bring your pull request')
  })
})

describe('in a project the person\'s computers share', () => {
  let ownership: FakeOwnership
  beforeEach(() => { ownership = new FakeOwnership() })

  it('merges only what is still this computer\'s, asked right before', async () => {
    const id = spec('Mine'), { ports, asked } = github({ [PR(1)]: 'ready' })
    deliver(id, PR(1))
    env.ownership = ownership
    ownership.onConfirm = () => { ownership.away.set(`#${id}`, 'MacBook') }
    ownership.delivered.add(`#${id}`)
    const theirs = { code: 'delivered-elsewhere', message: `Spec #${id} was delivered from MacBook: it is merged or changed there, or here once this computer goes on with it.`, details: ['MacBook'] }
    await expect(mergeSpec(env, id, ports)).rejects.toMatchObject(theirs)
    expect(asked).toEqual([])
    // It can still be looked at, and says where it is merged; asked again, its turn is not.
    expect(await specMergeView(env, id, ports)).toMatchObject({ state: 'ready', elsewhere: 'MacBook' })
    ownership.asked = []
    await expect(mergeSpec(env, id, ports)).rejects.toMatchObject(theirs)
    expect(ownership.asked).toEqual([])
    ownership.away.clear(); ownership.onConfirm = () => {}; ownership.asked = []
    expect(await specMergeView(env, id, ports)).not.toHaveProperty('elsewhere')
    expect((await mergeSpec(env, id, ports)).merged).toEqual([PR(1)])
    expect(ownership.asked[0]).toBe(`confirm #${id}`)
  })

  it('merges nothing more once another computer takes it, and says what went in', async () => {
    const id = spec('Mine'), { ports, asked } = github({ [PR(1)]: 'ready', [PR(2)]: 'ready' })
    deliver(id, PR(1), PR(2))
    env.ownership = ownership
    const merge = ports.merge
    ports.merge = async (url, head) => { ownership.onConfirm = () => { ownership.away.set(`#${id}`, 'MacBook') }; return merge(url, head) }
    expect(await mergeSpec(env, id, ports)).toMatchObject({ merged: [PR(1)], changes: [], refused: { url: PR(2), reason: 'failed', detail: expect.stringContaining('MacBook') } })
    expect(asked).toEqual([`${PR(1)}@${HEAD(1)}`])
  })

  it('offers no agent of this computer for a delivery another one built: it has neither the checkout nor the conversation', async () => {
    const id = spec('Theirs'), { ports } = github({ [PR(1)]: 'conflict' })
    deliver(id, PR(1)); changeSpec(PERSON, env, id, record => ({ ...record, conversationId: 'conv-on-the-other' }))
    env.ownership = ownership
    expect(await specMergeView(env, id, ports)).toMatchObject({ state: 'waiting', reason: 'conflict' })
    expect((await specMergeView(env, id, ports)).resolver).toBeUndefined()
  })

  it('merges a chain as one, and asks nobody here to put right what another computer has', async () => {
    const first = spec('First'), second = spec('Second')
    createChain(env, { name: 'M', specs: [first, second] })
    launchChainByPerson(PERSON, env, 'K1')
    for (const id of [first, second]) { deliver(id, PR(7)); finishRail(id); changeSpec(PERSON, env, id, record => ({ ...record, conversationId: `conv-${id}` })); writeSpecWorkspace(env.projectHome, id, { createdAt: 'then', repositories: [{ id: 'app', name: 'App', path: path.join(root, 'wt'), baseSha: 'a'.repeat(40), branch: 'feat/m' }] }) }
    env.ownership = ownership
    const said: string[] = [], ports: ResolvePorts = { ...github({ [PR(7)]: 'conflict' }).ports, say: conversationId => { said.push(conversationId) } }
    ownership.away = new Map([['K1', 'MacBook'], [`#${first}`, 'MacBook'], [`#${second}`, 'MacBook']])
    ownership.delivered.add('K1')
    const seen = await chainMergeView(env, 'K1', ports)
    expect([seen.resolver, seen.elsewhere]).toEqual([undefined, 'MacBook'])
    await expect(resolveChain(env, 'p1', 'K1', ports)).rejects.toMatchObject({ code: 'delivered-elsewhere', message: expect.stringMatching(/^Chain K1 was delivered from MacBook/) })
    ownership.away.clear()
    expect(await resolveChain(env, 'p1', 'K1', ports)).toMatchObject({ resolving: { spec: second } })
    expect(said).toEqual([`conv-${second}`])
    expect(ownership.asked).toEqual(['confirm K1'])
    await mergeChain(env, 'K1', github({ [PR(7)]: 'ready' }).ports)
    expect(ownership.asked).toEqual(['confirm K1', 'confirm K1'])
  })
})
