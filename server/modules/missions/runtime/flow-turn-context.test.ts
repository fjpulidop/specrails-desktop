import { describe, expect, it } from 'vitest'
import { INTENT_PLAN_REMINDER, intentTurnNote } from './flow-turn-context'

/** The Intent segment as agent-chat-manager inlined it before (same facts). */
function previousNote(cwd: string, branch: string): string {
  return ` | Intent: worktree=${JSON.stringify(cwd)} branch=${branch} (write only inside it) | Plan: if this turn's work has more than one step, show your plan before the first change; mark each step in_progress right before starting it and completed as soon as it is done, one at a time, never all at the end (your task/todo list, or specrails_mission plan)`
}

describe('intentTurnNote', () => {
  const cwd = '/Users/dev/.specrails/projects/app/worktrees/0f3c9a2e/ticket-12'

  it('keeps the dynamic facts and a short plan reminder for parallel steps', () => {
    const note = intentTurnNote({ cwd, branch: 'feat/12-idea' })
    expect(note).toBe(` | Intent: worktree=${JSON.stringify(cwd)} branch=feat/12-idea (write only inside it) | ${INTENT_PLAN_REMINDER}`)
    expect(note).toContain('in_progress')
    expect(note).toContain('completed once verified')
    expect(note).toContain('parallel steps OK')
    expect(note).toContain('[step N]')
    // Shorter than the one-step-at-a-time reminder it replaces (153 characters): room for the language line.
    expect(INTENT_PLAN_REMINDER.length).toBeLessThan(140)
  })

  it('is much shorter than the note it replaces', () => {
    const before = previousNote(cwd, 'feat/12-idea').length
    const after = intentTurnNote({ cwd, branch: 'feat/12-idea' }).length
    expect(after).toBeLessThan(before * 0.75)
  })

  it('lists every worktree and the launch order of a multi-repository Intent', () => {
    const note = intentTurnNote({ cwd: '/wt/a', branch: 'feat/1', worktrees: [{ name: 'api', path: '/wt/a' }, { name: 'web', path: '/wt/b' }], launchOrder: 'api → web' })
    expect(note).toContain('worktrees=api:"/wt/a", web:"/wt/b" branch=feat/1 (all) (write only inside these; cwd is the first) | Launch order: api → web')
  })

  it('lists the execution slot classes when the project declares some (zero characters otherwise)', () => {
    const note = intentTurnNote({ cwd, branch: null }, { slots: 'Slots: heavy=any heavy command' })
    expect(note.endsWith(' | Slots: heavy=any heavy command')).toBe(true)
    expect(intentTurnNote({ cwd, branch: null }, { slots: null })).toBe(intentTurnNote({ cwd, branch: null }))
  })

  it('says last what the living spec still misses, when Specrails keeps it and something is missing', () => {
    const note = intentTurnNote({ cwd, branch: null }, { slots: 'Slots: heavy=any heavy command', spec: '2 requirements with no tagged test (a/b, a/c)' })
    expect(note.endsWith(' | Slots: heavy=any heavy command | Spec still misses: 2 requirements with no tagged test (a/b, a/c)')).toBe(true)
    expect(intentTurnNote({ cwd, branch: null }, { spec: null })).toBe(intentTurnNote({ cwd, branch: null }))
  })

  it('holds only facts of the whole Intent: the same bytes on every turn (the telemetry goes last, apart)', () => {
    const turn = { cwd, branch: 'feat/12-idea' }
    expect(intentTurnNote(turn, { slots: 'Slots: heavy=any heavy command' })).toBe(intentTurnNote({ ...turn }, { slots: 'Slots: heavy=any heavy command' }))
    expect(intentTurnNote(turn)).not.toContain('Telemetry')
  })
})
