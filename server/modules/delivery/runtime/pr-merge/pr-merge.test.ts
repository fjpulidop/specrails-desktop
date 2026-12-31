import { describe, expect, it } from 'vitest'
import type { Exec } from '../pr-publisher'
import { mergeMethodOf, mergePullRequest, prMergePorts, readPrMergeability, repositoryOf } from './pr-merge'

const URL_ = 'https://github.com/acme/app/pull/28'
const HEAD = 'a'.repeat(40)
const run = (name: string, status: string, conclusion: string | null) => ({ __typename: 'CheckRun', name, status, conclusion })
const view = (over: Record<string, unknown> = {}) => ({ number: 28, state: 'OPEN', isDraft: true, mergeable: 'MERGEABLE', mergeStateStatus: 'DRAFT', reviewDecision: '', headRefOid: HEAD, baseRefName: 'main', statusCheckRollup: [run('test', 'COMPLETED', 'SUCCESS')], ...over })

/** A `gh` that answers each command from `answers` (by its first two words), and records what it was asked. */
function gh(answers: Record<string, Array<{ code?: number; stdout?: string; stderr?: string }>>) {
  const calls: string[][] = []
  const exec: Exec = {
    run: async (_cmd, args) => {
      calls.push(args)
      const queue = answers[`${args[0]} ${args[1]}`] ?? []
      const next = queue.length > 1 ? queue.shift()! : queue[0] ?? { code: 1, stderr: 'unexpected' }
      return { code: next.code ?? 0, stdout: next.stdout ?? '', stderr: next.stderr ?? '' }
    },
  }
  return { exec, calls }
}
const json = (value: unknown) => ({ stdout: JSON.stringify(value) })
const state = async (over: Record<string, unknown>) => (await readPrMergeability(gh({ 'pr view': [json(view(over))] }).exec, '/repo', URL_)).state

describe('readPrMergeability: what GitHub says, in one reason the person can read', () => {
  it('is ready once the checks passed and nothing else holds it, a draft included', async () => {
    expect(await readPrMergeability(gh({ 'pr view': [json(view())] }).exec, '/repo', URL_)).toEqual({ url: URL_, number: 28, state: 'ready', draft: true, headSha: HEAD, base: 'main', failing: [] })
    expect(await state({ isDraft: false, mergeStateStatus: 'CLEAN' })).toBe('ready')
    // A repository with no checks at all.
    expect(await state({ isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [] })).toBe('ready')
  })

  it('says what holds it, the most pressing first', async () => {
    expect(await state({ state: 'MERGED' })).toBe('merged')
    expect(await state({ state: 'CLOSED' })).toBe('closed')
    expect(await state({ mergeable: 'CONFLICTING', statusCheckRollup: [run('test', 'COMPLETED', 'FAILURE')] })).toBe('conflict')
    expect(await state({ mergeStateStatus: 'DIRTY' })).toBe('conflict')
    expect(await state({ statusCheckRollup: [run('test', 'COMPLETED', 'FAILURE'), run('lint', 'IN_PROGRESS', null)] })).toBe('checks-failing')
    expect(await state({ statusCheckRollup: [run('test', 'IN_PROGRESS', null)] })).toBe('checks-pending')
    expect(await state({ reviewDecision: 'REVIEW_REQUIRED' })).toBe('needs-review')
    expect(await state({ reviewDecision: 'CHANGES_REQUESTED' })).toBe('needs-review')
    expect(await state({ isDraft: false, mergeStateStatus: 'BEHIND' })).toBe('behind')
    expect(await state({ isDraft: false, mergeStateStatus: 'BLOCKED' })).toBe('blocked')
    expect(await state({ mergeable: 'UNKNOWN' })).toBe('checking')
  })

  it('does not guess when GitHub cannot be asked', async () => {
    expect((await readPrMergeability(gh({ 'pr view': [{ code: 1, stderr: 'no auth' }] }).exec, '/repo', URL_)).state).toBe('unknown')
    expect((await readPrMergeability(gh({ 'pr view': [{ stdout: 'not json' }] }).exec, '/repo', URL_))).toMatchObject({ state: 'unknown', number: 28 })
  })
})

describe('mergePullRequest', () => {
  const ready = json(view())
  const merged = json(view({ state: 'MERGED', isDraft: false }))

  it('makes a draft ready, then merges exactly the head it read, the way the repository allows', async () => {
    const { exec, calls } = gh({ 'pr view': [ready, merged], 'repo view': [json({ mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true })], 'pr ready': [{}], 'pr merge': [{}] })
    expect(await mergePullRequest(exec, '/repo', URL_, HEAD)).toEqual({ merged: true })
    expect(calls).toContainEqual(['repo', 'view', 'acme/app', '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed'])
    expect(calls).toContainEqual(['pr', 'ready', URL_])
    expect(calls).toContainEqual(['pr', 'merge', URL_, '--merge', '--match-head-commit', HEAD])
    // Never deletes the branch itself: the repository's own setting does.
    expect(calls.flat()).not.toContain('--delete-branch')
    expect(calls.findIndex(args => args[1] === 'ready')).toBeLessThan(calls.findIndex(args => args[1] === 'merge'))
  })

  it('refuses what is not ready, or a head that moved since it was read, without touching it', async () => {
    const failing = gh({ 'pr view': [json(view({ statusCheckRollup: [run('test', 'COMPLETED', 'FAILURE')] }))] })
    expect(await mergePullRequest(failing.exec, '/repo', URL_, HEAD)).toEqual({ merged: false, reason: 'checks-failing' })
    expect(failing.calls.every(args => args[1] === 'view')).toBe(true)
    const moved = gh({ 'pr view': [json(view({ headRefOid: 'b'.repeat(40) }))] })
    expect(await mergePullRequest(moved.exec, '/repo', URL_, HEAD)).toEqual({ merged: false, reason: 'moved' })
    expect(moved.calls.some(args => args[1] === 'merge' || args[1] === 'ready')).toBe(false)
  })

  it('says what GitHub answered when it refuses, and that a merge queue took it', async () => {
    const refused = gh({ 'pr view': [json(view({ isDraft: false }))], 'repo view': [json({ mergeCommitAllowed: true })], 'pr merge': [{ code: 1, stderr: 'X Pull request acme/app#28 is not mergeable: the base branch policy prohibits the merge.\n' }] })
    expect(await mergePullRequest(refused.exec, '/repo', URL_, HEAD)).toEqual({ merged: false, reason: 'failed', detail: 'X Pull request acme/app#28 is not mergeable: the base branch policy prohibits the merge.' })
    const queued = gh({ 'pr view': [json(view({ isDraft: false })), json(view({ isDraft: false }))], 'repo view': [json({})], 'pr merge': [{}] })
    expect(await mergePullRequest(queued.exec, '/repo', URL_, HEAD)).toEqual({ merged: false, queued: true })
    // Already in: nothing to do.
    expect(await mergePullRequest(gh({ 'pr view': [merged] }).exec, '/repo', URL_, HEAD)).toEqual({ merged: true })
  })

  it('merges with a merge commit where allowed, else squash, else rebase', async () => {
    const method = (allowed: Record<string, boolean> | null) => mergeMethodOf(gh({ 'repo view': [allowed ? json(allowed) : { code: 1 }] }).exec, '/repo', URL_)
    expect(await method({ mergeCommitAllowed: true, squashMergeAllowed: true })).toBe('--merge')
    expect(await method({ mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: true })).toBe('--squash')
    expect(await method({ mergeCommitAllowed: false, squashMergeAllowed: false, rebaseMergeAllowed: true })).toBe('--rebase')
    expect(await method(null)).toBe('--merge')
    expect(repositoryOf('https://github.com/acme/app/pull/3')).toBe('acme/app')
    expect(repositoryOf('https://git.example.com/acme/app/pull/3')).toBe('git.example.com/acme/app')
    expect(repositoryOf('https://github.com/acme/app/issues/3')).toBeNull()
    expect(repositoryOf('not a url')).toBeNull()
  })
})

describe('prMergePorts: only the pull requests of the project', () => {
  it('neither reads nor merges one of another repository, whatever it is asked', async () => {
    const { exec, calls } = gh({ 'pr view': [json(view())], 'pr merge': [{}] })
    const ports = prMergePorts(exec, '/repo', async url => url !== URL_)
    expect(await ports.read(URL_)).toEqual({ url: URL_, number: 28, state: 'foreign', draft: false, headSha: null, base: null, failing: [] })
    expect(await ports.merge(URL_, HEAD)).toEqual({ merged: false, reason: 'foreign' })
    expect(calls).toEqual([])
    expect((await ports.read('https://github.com/acme/app/pull/29')).state).toBe('ready')
    expect(calls).toHaveLength(1)
  })
})
