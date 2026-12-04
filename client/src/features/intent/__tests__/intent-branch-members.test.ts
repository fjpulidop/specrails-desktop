import { describe, expect, it } from 'vitest'
import { flowBranchMembers } from '../components/IntentStripControls'
import type { IntentRepositoryOption, IntentSession } from '../lib/intent-api'

const repositories = [
  { id: 'primary', name: 'App', isPrimary: true },
  { id: 'repo-b', name: 'Api', isPrimary: false },
] as unknown as IntentRepositoryOption[]
const session = (overrides: Partial<IntentSession>): IntentSession => ({
  id: 'f1', conversationId: 'c1', ticketId: 1, state: 'active', branch: 'feat/x', worktreePath: '/wt', baseSha: null, headSha: null, railIndex: null, deliveryId: null, step: null, ...overrides,
}) as IntentSession
const companion = (repositoryId: string, branch: string) => ({ repositoryId, branch, worktreePath: `/wt/${repositoryId}`, baseSha: null, headSha: null })

describe('flowBranchMembers', () => {
  it('keeps a repository without a branch as a pending member and never borrows flow.branch for it', () => {
    const members = flowBranchMembers(session({ companions: [companion('repo-b', '')] }), repositories)
    expect(members).toEqual([
      { repositoryId: 'primary', name: 'App', branch: 'feat/x' },
      { repositoryId: 'repo-b', name: 'Api', branch: null },
    ])
  })
  it('keeps both rows when two repositories share a branch name', () => {
    const members = flowBranchMembers(session({ companions: [companion('repo-b', 'feat/x')] }), repositories)
    expect(members.map((m) => [m.name, m.branch])).toEqual([['App', 'feat/x'], ['Api', 'feat/x']])
  })
  it('shows the primary as pending before its worktree exists, and ignores a duplicated companion', () => {
    const members = flowBranchMembers(session({ branch: null, companions: [companion('primary', 'feat/y')] }), repositories)
    expect(members).toEqual([{ repositoryId: 'primary', name: 'App', branch: null }])
  })
  it('falls back to the id when the repository list has no name for it', () => {
    expect(flowBranchMembers(session({ repositoryId: 'x' }), []).map((m) => m.name)).toEqual(['x'])
  })
})
