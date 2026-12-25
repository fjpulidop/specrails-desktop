import { describe, expect, it } from 'vitest'
import { intentTurnNote } from './flow-turn-context'

describe('intentTurnNote', () => {
  const cwd = '/Users/dev/.specrails/projects/app/worktrees/0f3c9a2e/ticket-12'

  it('says where the work is and nothing else: how to show the plan is in the instructions, not on every turn', () => {
    expect(intentTurnNote({ cwd, branch: 'feat/12-idea' })).toBe(` | Intent: worktree=${JSON.stringify(cwd)} branch=feat/12-idea (write only inside it)`)
  })

  it('lists every worktree of a multi-repository build', () => {
    const note = intentTurnNote({ cwd: '/wt/a', branch: 'feat/1', worktrees: [{ name: 'api', path: '/wt/a' }, { name: 'web', path: '/wt/b' }] })
    expect(note).toContain('worktrees=api:"/wt/a", web:"/wt/b" branch=feat/1 (all) (write only inside these; cwd is the first)')
    expect(note).not.toContain('Launch order')
  })

  it('lists the execution slot classes when the project declares some (zero characters otherwise)', () => {
    const note = intentTurnNote({ cwd, branch: null }, { slots: 'Slots: heavy=any heavy command' })
    expect(note.endsWith(' | Slots: heavy=any heavy command')).toBe(true)
    expect(intentTurnNote({ cwd, branch: null }, { slots: null })).toBe(intentTurnNote({ cwd, branch: null }))
  })

  it('holds only facts of the whole Intent: the same bytes on every turn (the telemetry goes last, apart)', () => {
    const turn = { cwd, branch: 'feat/12-idea' }
    expect(intentTurnNote(turn, { slots: 'Slots: heavy=any heavy command' })).toBe(intentTurnNote({ ...turn }, { slots: 'Slots: heavy=any heavy command' }))
    expect(intentTurnNote(turn)).not.toContain('Telemetry')
  })
})
