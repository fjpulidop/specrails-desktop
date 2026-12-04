import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
  it('[spec:explore-branch-status/pending-branch-status] keeps a repository without a branch as a pending member and never borrows flow.branch for it', () => {
    const members = flowBranchMembers(session({ companions: [companion('repo-b', '')] }), repositories)
    expect(members).toEqual([
      { repositoryId: 'primary', name: 'App', branch: 'feat/x' },
      { repositoryId: 'repo-b', name: 'Api', branch: null },
    ])
  })
  it('[spec:explore-branch-status/rows-stay-distinct-when-branch-names-match] keeps both rows when two repositories share a branch name', () => {
    const members = flowBranchMembers(session({ companions: [companion('repo-b', 'feat/x')] }), repositories)
    expect(members.map((m) => [m.name, m.branch])).toEqual([['App', 'feat/x'], ['Api', 'feat/x']])
  })
  it('[spec:explore-branch-status/every-participating-repository-is-listed-by-name] [spec:explore-branch-status/pending-branch-status] shows the primary as pending before its worktree exists, and ignores a duplicated companion', () => {
    const members = flowBranchMembers(session({ branch: null, companions: [companion('primary', 'feat/y')] }), repositories)
    expect(members).toEqual([{ repositoryId: 'primary', name: 'App', branch: null }])
  })
  it('[spec:explore-branch-status/every-participating-repository-is-listed-by-name] falls back to the id when the repository list has no name for it', () => {
    expect(flowBranchMembers(session({ repositoryId: 'x' }), []).map((m) => m.name)).toEqual(['x'])
  })
})

describe('branch strings in every locale', () => {
  it('[spec:explore-branch-status/localized-branch-strings] has the pending label and a copy label that interpolates the repository in all eight locales', () => {
    for (const lng of ['en', 'es', 'de', 'fr', 'it', 'ja', 'pt', 'zh']) {
      const agent = JSON.parse(readFileSync(resolve(__dirname, `../../../locales/${lng}/agent.json`), 'utf8'))
      expect(agent.flow.panel.branchPending, lng).toBeTruthy()
      expect(agent.git.copyBranchOf, lng).toContain('{{repository}}')
    }
  })
})
