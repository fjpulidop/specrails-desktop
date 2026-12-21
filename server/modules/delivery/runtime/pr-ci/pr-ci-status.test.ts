import { describe, expect, it } from 'vitest'
import type { Exec } from '../pr-publisher'
import { readPrCiStatus, readPrLifecycle } from './pr-ci-status'

const view = (over: Record<string, unknown>) => JSON.stringify({ state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'UNSTABLE', headRefOid: 'a'.repeat(40), statusCheckRollup: [], ...over })
const exec = (stdout: string, code = 0): Exec => ({ run: async () => ({ code, stdout, stderr: '' }) })
const run = (name: string, status: string, conclusion: string | null) => ({ __typename: 'CheckRun', name, status, conclusion })

describe('readPrCiStatus', () => {
  it('reads red with the failing check names, pending while checks run, green when all passed', async () => {
    expect(await readPrCiStatus(exec(view({ statusCheckRollup: [run('secret-scan', 'COMPLETED', 'FAILURE'), run('test', 'COMPLETED', 'FAILURE'), run('quality', 'COMPLETED', 'SUCCESS')] })), '/repo', 'u'))
      .toMatchObject({ state: 'red', total: 3, failing: ['secret-scan', 'test'], headSha: 'a'.repeat(40) })
    expect(await readPrCiStatus(exec(view({ statusCheckRollup: [run('quality', 'IN_PROGRESS', null), run('lint', 'COMPLETED', 'SUCCESS')] })), '/repo', 'u')).toMatchObject({ state: 'pending', pending: 1 })
    expect(await readPrCiStatus(exec(view({ statusCheckRollup: [run('quality', 'COMPLETED', 'SUCCESS')] })), '/repo', 'u')).toMatchObject({ state: 'green' })
    expect(await readPrCiStatus(exec(view({})), '/repo', 'u')).toMatchObject({ state: 'none' })
  })

  it('reports conflicts, closed PRs and unreadable answers without guessing', async () => {
    expect(await readPrCiStatus(exec(view({ mergeable: 'CONFLICTING' })), '/repo', 'u')).toMatchObject({ state: 'conflict' })
    expect(await readPrCiStatus(exec(view({ state: 'MERGED' })), '/repo', 'u')).toMatchObject({ state: 'closed' })
    expect(await readPrCiStatus(exec('', 1), '/repo', 'u')).toMatchObject({ state: 'unknown' })
    expect(await readPrCiStatus(exec('not json'), '/repo', 'u')).toMatchObject({ state: 'unknown' })
  })
})

describe('readPrLifecycle', () => {
  it('tells a merged pull request from one closed without being merged, an open one and one it could not read', async () => {
    expect(await readPrLifecycle(exec('{"state":"MERGED"}'), '/repo', 'u')).toBe('merged')
    expect(await readPrLifecycle(exec('{"state":"CLOSED"}'), '/repo', 'u')).toBe('closed')
    expect(await readPrLifecycle(exec('{"state":"OPEN"}'), '/repo', 'u')).toBe('open')
    expect(await readPrLifecycle(exec('', 1), '/repo', 'u')).toBe('unknown')
    expect(await readPrLifecycle(exec('not json'), '/repo', 'u')).toBe('unknown')
  })
})
