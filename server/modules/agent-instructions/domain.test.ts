import { describe, expect, it } from 'vitest'
import { AGENT_INSTRUCTIONS_MAX, AgentInstructionsValidationError, normalizeAgentInstructions, resolveAgentInstructions } from './domain'

describe('agent instructions domain', () => {
  it('normalizes line endings and surrounding space', () => {
    expect(normalizeAgentInstructions('  Use TDD.\r\nAlways.\r ')).toBe('Use TDD.\nAlways.')
    expect(normalizeAgentInstructions('   ')).toBe('')
  })

  it('rejects non-strings and text over the bound', () => {
    expect(() => normalizeAgentInstructions(42)).toThrow(AgentInstructionsValidationError)
    expect(() => normalizeAgentInstructions(null)).toThrow(AgentInstructionsValidationError)
    expect(() => normalizeAgentInstructions('x'.repeat(AGENT_INSTRUCTIONS_MAX + 1))).toThrow(/at most 8000/)
    expect(normalizeAgentInstructions('x'.repeat(AGENT_INSTRUCTIONS_MAX))).toHaveLength(AGENT_INSTRUCTIONS_MAX)
  })

  it('uses the project text when set, replacing the app-wide text', () => {
    expect(resolveAgentInstructions('Project rules', 'Global rules')).toEqual({ text: 'Project rules', source: 'project' })
  })

  it('inherits the app-wide text when the project has none', () => {
    expect(resolveAgentInstructions('', 'Global rules')).toEqual({ text: 'Global rules', source: 'app' })
    expect(resolveAgentInstructions('  \n', ' Global rules ')).toEqual({ text: 'Global rules', source: 'app' })
    expect(resolveAgentInstructions(null, undefined)).toEqual({ text: '', source: 'none' })
  })

  it('cuts a hand-edited project file to the bound', () => {
    const resolved = resolveAgentInstructions('y'.repeat(AGENT_INSTRUCTIONS_MAX + 50), '')
    expect(resolved.text).toHaveLength(AGENT_INSTRUCTIONS_MAX)
  })
})
