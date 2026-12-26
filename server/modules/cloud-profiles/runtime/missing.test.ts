import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { whatIsMissing, type Equipment } from './missing'

const complete: Equipment = { tools: async () => [], providers: async () => [], variables: async (_id, checks) => ({ names: [], ofChecks: checks, sure: true }) }
const shop = { projectId: 'shop', name: 'Shop', unset: [], repositories: [] }
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => undefined) })
afterEach(() => { vi.restoreAllMocks() })

describe('what is missing', () => {
  it('is only what is missing, each name once', async () => {
    expect(await whatIsMissing([shop], complete, false)).toEqual({ tools: [], providers: [], projects: [] })
    const asked: unknown[] = []
    const some: Equipment = {
      tools: async again => { asked.push(again); return [{ id: 'gh', name: 'GitHub CLI', why: 'not_installed' }] },
      providers: async (projectIds, again) => { asked.push(projectIds, again); return [{ id: 'codex', name: 'Codex', why: 'signed_out' }] },
      variables: async (_id, checks, again) => { asked.push(checks, again); return { names: ['TOKEN'], ofChecks: checks, sure: true } },
    }
    expect(await whatIsMissing([shop, { projectId: 'notes', name: 'Notes', unset: ['TOKEN', 'API_KEY'], repositories: ['web'] }], some, true)).toEqual({
      tools: [{ id: 'gh', name: 'GitHub CLI', why: 'not_installed' }], providers: [{ id: 'codex', name: 'Codex', why: 'signed_out' }],
      projects: [{ projectId: 'shop', name: 'Shop', variables: ['TOKEN'], repositories: [] }, { projectId: 'notes', name: 'Notes', variables: ['API_KEY', 'TOKEN'], ofChecks: ['API_KEY'], repositories: ['web'] }],
    })
    expect(asked).toEqual([true, ['shop', 'notes'], true, [], true, ['TOKEN', 'API_KEY'], true])
  })
  it('says what it knows when something does not answer or fails, and that it is not everything', async () => {
    const never: Equipment = { ...complete, tools: () => new Promise(() => undefined), providers: async () => { throw new Error('no') } }
    expect(await whatIsMissing([{ ...shop, unset: ['TOKEN'] }], never, false, 20)).toEqual({ tools: [], providers: [], unchecked: true, projects: [{ projectId: 'shop', name: 'Shop', variables: ['TOKEN'], ofChecks: ['TOKEN'], repositories: [] }] })
    const unsure: Equipment = { ...complete, variables: async () => ({ names: [], ofChecks: [], sure: false }) }
    expect(await whatIsMissing([shop], unsure, false)).toEqual({ tools: [], providers: [], projects: [], unchecked: true })
  })
})
