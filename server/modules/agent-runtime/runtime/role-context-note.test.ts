import { describe, expect, it } from 'vitest'
import { appendRoleContextNote } from './agent-runtime-bridge'
import { ROLE_PROMPT_MAX_CHARS, type RuntimeConfig } from './agent-runtime-settings'

describe('appendRoleContextNote (execution slots in rail and loop role context)', () => {
  const NOTE = 'Execution slots: run every command of these classes as `sr-slot run <class> -- <command>`: heavy=any heavy command.'

  it('adds one line to every role definition the run carries and leaves absent roles to Core', () => {
    const config = { rolePrompts: { developer: 'Build it.\n', reviewer: '  ' }, roles: { build: { prompt: 'Loop builder.' }, plan: {} } } as unknown as RuntimeConfig
    expect(appendRoleContextNote(config, NOTE)).toBe(true)
    expect(config.rolePrompts).toEqual({ developer: `Build it.\n\n${NOTE}`, reviewer: '  ' })
    expect((config.roles as Record<string, { prompt?: string }>).build!.prompt).toBe(`Loop builder.\n\n${NOTE}`)
    expect((config.roles as Record<string, { prompt?: string }>).plan!.prompt).toBeUndefined()
  })

  it('changes nothing without a note, and never pushes a definition past its limit', () => {
    const full = 'x'.repeat(ROLE_PROMPT_MAX_CHARS - 5)
    const config = { rolePrompts: { developer: full } } as unknown as RuntimeConfig
    expect(appendRoleContextNote(config, null)).toBe(false)
    expect(appendRoleContextNote(config, NOTE)).toBe(false)
    expect(config.rolePrompts!.developer).toBe(full)
  })
})
