import { describe, expect, it } from 'vitest'
import { phoneSpec, requestedPreHandOffRunning } from './mission-phone-spec'

const HEALTH = {
  change: 'add-a-thing', adopted: false,
  files: { changed: 9, explained: 8, unexplained: ['src/extra.ts'] },
  decisions: { total: 4, accounted: 3, missing: [{ id: 'D-004', text: 'the menu shrinks when it does not fit' }] },
  requirements: { added: 4, modified: 0, touched: 4, tagged: 3, untested: [{ id: 'ui/the-menu-fits', name: 'The menu fits' }], unknownTags: 2 },
}
const CHECKS = { verdict: 'failed', summary: '1 of 2 commands failed', current: true, step: 'step:1', at: '2026-12-14T18:46:14.000Z', commands: [
  { command: 'tools/test.sh', ok: false, seconds: 2, failures: ['a', 'b', 'c', 'd'], repositoryId: 'r-game' },
  { command: 'tools/docs.sh --check', ok: true, seconds: 6, failures: [], repositoryId: 'r-game' },
] }
const status = (over: Record<string, unknown> = {}) => ({ enabled: true, state: 'current', step: null, syncedAt: '2026-12-14T18:46:14.000Z', health: HEALTH, checking: false, checks: CHECKS, history: [], ...over })

describe('the Scribe pill on the phone', () => {
  it('lists the last pre-hand-off and what the spec still misses, counted as the Desktop pill counts them', () => {
    const spec = phoneSpec(status())!
    expect(spec).toMatchObject({ state: 'current', checking: false, held: false, syncedAt: '2026-12-14T18:46:14.000Z' })
    // One failing command, one requirement with no test, one decision, one file, two stale tags.
    expect(spec.open).toBe(6)
    expect(spec.checks).toEqual({ verdict: 'failed', current: true, at: '2026-12-14T18:46:14.000Z', commands: [
      { command: 'tools/test.sh', ok: false, seconds: 2, failures: ['a', 'b', 'c'] },
      { command: 'tools/docs.sh --check', ok: true, seconds: 6 },
    ] })
    expect(spec.health).toEqual({
      decisions: { total: 4, accounted: 3, missing: [{ id: 'D-004', text: 'the menu shrinks when it does not fit' }] },
      requirements: { touched: 4, tagged: 3, untested: [{ id: 'ui/the-menu-fits', name: 'The menu fits' }], unknownTags: 2 },
      unexplained: ['src/extra.ts'],
    })
  })

  it('is nothing when the Intent has no scribe and nothing ran, and something as soon as a check runs', () => {
    expect(phoneSpec(null)).toBeNull()
    expect(phoneSpec({})).toBeNull()
    expect(phoneSpec({ enabled: false, state: 'never', checking: false, checks: null, health: null, history: [] })).toBeNull()
    expect(phoneSpec({ enabled: false, state: 'never', checking: true, checks: null, health: null, history: [] })).toMatchObject({ checking: true, open: 0 })
    // The scribe is on and has not run yet: the pill is there, empty.
    expect(phoneSpec({ enabled: true, state: 'never', checking: false, checks: null, health: null, history: [] })).toEqual({ state: 'never', checking: false, held: false, open: 0 })
  })

  it('holds the Hand off control only while a pre-hand-off somebody asked for runs, never for a checkpoint', () => {
    const asked = status({ checking: true, history: [{ ref: 'step:2', kind: 'pre-hand-off', state: 'running', at: 'x' }] })
    expect(requestedPreHandOffRunning(asked)).toBe(true)
    expect(phoneSpec(asked)!.held).toBe(true)
    for (const other of [
      status({ checking: true, history: [{ ref: 'step:2', kind: 'pre-hand-off', state: 'running', at: 'x', automatic: true }] }),
      status({ checking: true, history: [{ ref: 'step:2', kind: 'sync', state: 'running', at: 'x' }] }),
      status({ checking: false, history: [{ ref: 'step:2', kind: 'pre-hand-off', state: 'integrated', at: 'x' }] }),
      status({ checking: true, history: [] }),
    ]) expect(phoneSpec(other)!.held, JSON.stringify(other.history)).toBe(false)
  })

  it('says where each command ran when the Intent spans repositories, and which ones no check covers', () => {
    const spec = phoneSpec(status({
      repositories: [{ id: 'r-game', name: 'game' }, { id: 'r-web', name: 'web' }],
      checks: { ...CHECKS, verdict: 'blocked', summary: 'No check covers web.', uncovered: ['r-web'] },
    }))!
    const checks = spec.checks as { commands: Array<{ repository?: string }>; uncovered: string[]; summary: string; verdict: string }
    expect(checks.commands.map((command) => command.repository)).toEqual(['game', 'game'])
    expect(checks).toMatchObject({ verdict: 'blocked', uncovered: ['web'], summary: 'No check covers web.' })
    // A check that could not run counts as one thing open, even when no command failed.
    expect(phoneSpec(status({ health: null, checks: { ...CHECKS, verdict: 'blocked', commands: [] } }))!.open).toBe(1)
  })

  it('carries the review of a pre-hand-off when it had one, and bounds every list', () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ command: `c${index}`, ok: true, seconds: 1, failures: [] }))
    const spec = phoneSpec(status({ checks: { ...CHECKS, verdict: 'passed', commands: many }, review: { approved: false, score: 73, summary: 's', issues: ['1', '2', '3', '4', '5', '6', '7'], unrequested: [] } }))!
    expect((spec.checks as { commands: unknown[]; moreCommands: number }).commands).toHaveLength(12)
    expect((spec.checks as { moreCommands: number }).moreCommands).toBe(18)
    expect(spec.review).toEqual({ approved: false, score: 73, issues: ['1', '2', '3', '4', '5'], moreIssues: 2 })
    // The checks pass: what is open is what the spec misses and what the review found.
    expect(spec.open).toBe(5 + 7)
  })
})
