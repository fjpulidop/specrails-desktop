import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  AgentRuntimeConfigError, ROLE_PROMPT_ADDITION_HEADING, ROLE_PROMPT_MAX_CHARS, ROLE_PROMPT_REPLACEMENT_MIN_CHARS,
  composeRoleDefinition, composeRoleDefinitions, describeRoleDefinitions, effectiveRuntimeRolePrompts, formatRoleDefinitionFacts,
  loadRuntimeRoleOverrides, loadRuntimeRolePrompts, mergeProjectRolePrompts, parseRuntimeRoleOverrides, readRoleDefinitionFacts, resolveInheritedRolePrompts,
  roleDefinitionHash, saveRuntimeRoleOverrides, validateRuntimeRoleOverrides,
} from './agent-runtime-settings'
import { initDb } from '../../../db'
import { createLoopRun, getLoopRun, readDefinitionRun, saveDefinitionRun } from '../../loops/runtime/loop-runs-store'
import type { LoopRunRequest } from '../../loops/runtime/loop-run-manager'

// Global role overrides: an override is an addition to the built-in definition unless it is a marked,
// plausible full replacement; every run records which definition each role received.

const defaults = { architect: 'Built-in architect definition', developer: 'Built-in developer definition', reviewer: 'Built-in reviewer definition', fixer: 'Built-in fixer definition' }
const definition = (label: string) => `## Your task: ${label}\n\n${'Follow the plan carefully and report what you changed. '.repeat(6)}`
const added = (base: string, text: string) => `${base}\n\n${ROLE_PROMPT_ADDITION_HEADING}\n\n${text}`

let home: string
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'role-overrides-'))
  vi.spyOn(os, 'homedir').mockImplementation(() => home)
  vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(home, { recursive: true, force: true }) })
const stored = () => path.join(home, '.specrails', 'runtime-role-prompts.json')
const writeStored = (value: unknown) => { fs.mkdirSync(path.dirname(stored()), { recursive: true }); fs.writeFileSync(stored(), JSON.stringify(value)) }

describe('override shape', () => {
  it('reads a bare string (the original file shape) as an addition, never as a replacement', () => {
    expect(parseRuntimeRoleOverrides({ architect: 'pollution-test string, 29ch' })).toEqual({ architect: { mode: 'append', text: 'pollution-test string, 29ch' } })
  })
  it('accepts the explicit shape for both modes', () => {
    expect(parseRuntimeRoleOverrides({ developer: { mode: 'append', text: 'Answer in Spanish' }, reviewer: { mode: 'replace', text: definition('review') } }))
      .toEqual({ developer: { mode: 'append', text: 'Answer in Spanish' }, reviewer: { mode: 'replace', text: definition('review') } })
  })
  it.each([
    null, [], 'text', { alien: 'x' }, { developer: ' ' }, { developer: 'x'.repeat(ROLE_PROMPT_MAX_CHARS + 1) }, { developer: 'x\0y' }, { developer: 7 }, { developer: null }, { developer: [] },
    { developer: { text: 'no mode' } }, { developer: { mode: 'merge', text: 'unknown mode' } }, { developer: { mode: 'append' } }, { developer: { mode: 'append', text: '  ' } },
    { developer: { mode: 'append', text: 'x', extra: true } },
  ])('rejects a malformed value (%j)', input => {
    expect(() => parseRuntimeRoleOverrides(input)).toThrow(AgentRuntimeConfigError)
  })
})

describe('writes', () => {
  it('refuses a replacement too short to be a role definition and says how to add instead', () => {
    expect(() => validateRuntimeRoleOverrides({ architect: { mode: 'replace', text: 'pollution-test string, 29ch' } }))
      .toThrow(new RegExp(`full replacement of the architect definition needs at least ${ROLE_PROMPT_REPLACEMENT_MIN_CHARS} characters.*mode "append"`))
    // Padding with whitespace does not make it a definition.
    expect(() => validateRuntimeRoleOverrides({ architect: { mode: 'replace', text: `short${' '.repeat(400)}` } })).toThrow(AgentRuntimeConfigError)
  })
  it('accepts a marked replacement that is a plausible definition', () => {
    expect(validateRuntimeRoleOverrides({ architect: { mode: 'replace', text: definition('plan') } }, defaults)).toEqual({ architect: { mode: 'replace', text: definition('plan') } })
  })
  it('refuses an addition that would push the joined definition over the engine ceiling', () => {
    const builtin = 'B'.repeat(ROLE_PROMPT_MAX_CHARS - 50)
    expect(() => validateRuntimeRoleOverrides({ architect: 'A'.repeat(60) }, { ...defaults, architect: builtin })).toThrow(/architect definition with its global addition has \d+ characters; the limit is 20000/)
    expect(validateRuntimeRoleOverrides({ architect: 'A' }, { ...defaults, architect: 'B'.repeat(1000) })).toEqual({ architect: { mode: 'append', text: 'A' } })
  })
  it('stores additions as bare strings and replacements as marked objects, and nothing on a refused write', () => {
    saveRuntimeRoleOverrides({ developer: 'Answer in Spanish', reviewer: { mode: 'replace', text: definition('review') } }, defaults)
    expect(JSON.parse(fs.readFileSync(stored(), 'utf8'))).toEqual({ developer: 'Answer in Spanish', reviewer: { mode: 'replace', text: definition('review') } })
    const before = fs.readFileSync(stored(), 'utf8')
    expect(() => saveRuntimeRoleOverrides({ reviewer: { mode: 'replace', text: 'tiny' } }, defaults)).toThrow(AgentRuntimeConfigError)
    expect(fs.readFileSync(stored(), 'utf8')).toBe(before)
    expect(loadRuntimeRoleOverrides()).toEqual({ developer: { mode: 'append', text: 'Answer in Spanish' }, reviewer: { mode: 'replace', text: definition('review') } })
  })
})

describe('stored files from earlier builds', () => {
  it('keeps a legacy string file loadable and applies it as an addition to the built-in definition', () => {
    writeStored({ architect: 'pollution-test string, 29ch' })
    expect(loadRuntimeRoleOverrides()).toEqual({ architect: { mode: 'append', text: 'pollution-test string, 29ch' } })
    const effective = effectiveRuntimeRolePrompts(defaults)
    expect(effective.architect).toBe(added(defaults.architect, 'pollution-test string, 29ch'))
    expect(effective.architect).toContain(defaults.architect)
    expect(effective.developer).toBe(defaults.developer)
  })
  it('does not offer an addition as a whole definition to callers that spread it over the defaults', () => {
    writeStored({ architect: 'pollution-test string, 29ch', reviewer: { mode: 'replace', text: definition('review') } })
    expect(loadRuntimeRolePrompts()).toEqual({ reviewer: definition('review') })
    expect({ ...defaults, ...loadRuntimeRolePrompts() }.architect).toBe(defaults.architect)
  })
  it('is empty without a file and fails closed on a malformed one', () => {
    expect(loadRuntimeRoleOverrides()).toEqual({})
    writeStored({ architect: { mode: 'sideways', text: 'x' } })
    expect(() => loadRuntimeRoleOverrides()).toThrow(AgentRuntimeConfigError)
  })
})

describe('composition', () => {
  it('uses the built-in definition untouched without an override', () => {
    expect(composeRoleDefinition('architect', defaults.architect, undefined)).toEqual({ text: defaults.architect })
    expect(composeRoleDefinition('fixer', undefined, undefined)).toBeUndefined()
  })
  it('replaces only with a marked plausible definition', () => {
    expect(composeRoleDefinition('architect', defaults.architect, { mode: 'replace', text: definition('plan') })).toEqual({ text: definition('plan'), mode: 'replace' })
  })
  it('applies a hand-edited implausible replacement as an addition and flags it', () => {
    expect(composeRoleDefinition('architect', defaults.architect, { mode: 'replace', text: 'tiny' }))
      .toEqual({ text: added(defaults.architect, 'tiny'), mode: 'append', flag: 'implausible-replacement' })
  })
  it('lets a fixer addition ride on the developer definition when the engine has no fixer default', () => {
    const older = { architect: defaults.architect, developer: defaults.developer, reviewer: defaults.reviewer }
    expect(composeRoleDefinitions(older, {}).fixer).toBeUndefined()
    expect(composeRoleDefinitions(older, { fixer: { mode: 'append', text: 'Repair only' } }).fixer).toEqual({ text: added(defaults.developer, 'Repair only'), mode: 'append' })
    // A loop recipe's `inherit` fixer keeps following the (overridden) developer definition.
    const effective = effectiveRuntimeRolePrompts(older, { developer: { mode: 'append', text: 'Small commits' } })
    expect(resolveInheritedRolePrompts({ rolePrompts: { fixer: 'inherit' }, roles: {} }, effective).rolePrompts).toEqual({ fixer: added(defaults.developer, 'Small commits') })
  })
  it('refuses a WRITE whose joined definition is over the engine ceiling', () => {
    expect(() => composeRoleDefinition('architect', 'B'.repeat(ROLE_PROMPT_MAX_CHARS - 10), { mode: 'append', text: 'more' }, { strict: true })).toThrow(AgentRuntimeConfigError)
  })
  it('never fails a launch on a stored addition that no longer fits: it is left out and flagged', () => {
    const builtin = 'B'.repeat(ROLE_PROMPT_MAX_CHARS - 10)
    expect(composeRoleDefinition('architect', builtin, { mode: 'append', text: 'more' })).toEqual({ text: builtin, mode: 'append', flag: 'addition-dropped' })
    // A short hand-edited "replacement" that does not fit either never becomes the definition.
    expect(composeRoleDefinition('architect', builtin, { mode: 'replace', text: 'tiny' })).toEqual({ text: builtin, mode: 'append', flag: 'addition-dropped' })
    // Not even a text long enough to be a definition, while it is shorter than the one it would replace.
    expect(composeRoleDefinition('architect', builtin, { mode: 'append', text: 'x'.repeat(500) })).toMatchObject({ text: builtin, flag: 'addition-dropped' })
  })
  it('keeps a whole definition saved by an earlier build as the definition when it cannot be an addition', () => {
    // Earlier builds stored a full replacement as a bare string of up to 20 000 characters.
    const builtin = 'B'.repeat(6000)
    const legacy = `## My reviewer\n\n${'Judge every criterion. '.repeat(700)}`
    expect(legacy.length).toBeGreaterThan(ROLE_PROMPT_MAX_CHARS - builtin.length)
    expect(composeRoleDefinition('reviewer', builtin, { mode: 'append', text: legacy })).toEqual({ text: legacy, mode: 'replace', flag: 'oversized-addition' })
    const stored = { reviewer: { mode: 'append' as const, text: legacy } }
    const facts = describeRoleDefinitions({ definitions: effectiveRuntimeRolePrompts({ ...defaults, reviewer: builtin }, stored), defaults: { ...defaults, reviewer: builtin }, overrides: stored, ownSource: () => 'project' })
    expect(facts.reviewer).toEqual({ source: 'global', mode: 'replace', hash: roleDefinitionHash(legacy), chars: legacy.length, flag: 'oversized-addition' })
    expect(formatRoleDefinitionFacts(facts)).toContain('reviewer: overridden (global, full replacement, too long to add: applied as the whole definition)')
  })
})

describe('project role texts', () => {
  const effective = effectiveRuntimeRolePrompts(defaults, { architect: { mode: 'append', text: 'Small plans' } })
  it('takes a complete project definition as the role definition, as before', () => {
    const merged = mergeProjectRolePrompts(effective, { reviewer: definition('project review'), verifier: 'Check it' })
    expect(merged.rolePrompts).toEqual({ ...effective, reviewer: definition('project review'), verifier: 'Check it' })
    expect(merged.additions).toEqual({})
  })
  it('adds a project text too short to be a definition instead of letting it replace a built-in role', () => {
    const merged = mergeProjectRolePrompts(effective, { reviewer: 'Be strict', architect: ' Ask first ' })
    expect(merged.rolePrompts.reviewer).toBe(added(defaults.reviewer, 'Be strict'))
    // It sits on the effective definition: the global addition stays.
    expect(merged.rolePrompts.architect).toBe(added(effective.architect!, 'Ask first'))
    expect(merged.additions).toEqual({ reviewer: 'short-definition', architect: 'short-definition' })
    const facts = describeRoleDefinitions({ definitions: merged.rolePrompts, defaults, overrides: {}, ownSource: () => 'project', projectAdditions: merged.additions })
    expect(facts.reviewer).toEqual({ source: 'project', mode: 'append', hash: roleDefinitionHash(merged.rolePrompts.reviewer!), chars: merged.rolePrompts.reviewer!.length, flag: 'short-definition' })
    expect(formatRoleDefinitionFacts({ reviewer: facts.reviewer! })).toBe(`reviewer: overridden (project, short text added to the built-in definition) ${facts.reviewer!.hash}`)
  })
  it('leaves a short text out when even the addition does not fit, and never throws', () => {
    const big = { ...defaults, reviewer: 'B'.repeat(ROLE_PROMPT_MAX_CHARS - 5) }
    const merged = mergeProjectRolePrompts(big, { reviewer: 'Be strict' })
    expect(merged.rolePrompts.reviewer).toBe(big.reviewer)
    expect(merged.additions).toEqual({ reviewer: 'addition-dropped' })
  })
  it('follows the developer definition for a short fixer text on an engine without a fixer default', () => {
    const older = { architect: defaults.architect, developer: defaults.developer, reviewer: defaults.reviewer }
    expect(mergeProjectRolePrompts(older, { fixer: 'Repair only' }).rolePrompts.fixer).toBe(added(defaults.developer, 'Repair only'))
  })
})

describe('per-run facts', () => {
  const overrides = { architect: { mode: 'append' as const, text: 'pollution-test string, 29ch' }, reviewer: { mode: 'replace' as const, text: definition('review') } }
  const effective = effectiveRuntimeRolePrompts(defaults, overrides)
  it('names the source, mode and hash of the exact text each role received', () => {
    const facts = describeRoleDefinitions({
      definitions: { architect: effective.architect, developer: effective.developer, reviewer: effective.reviewer, fixer: definition('project fixer'), plan: effective.architect, assess: defaults.developer, decider: 'Pick the next step.' },
      defaults, overrides, ownSource: role => role === 'decider' ? 'loop' : 'project',
    })
    expect(facts).toEqual({
      architect: { source: 'global', mode: 'append', hash: roleDefinitionHash(effective.architect!), chars: effective.architect!.length },
      developer: { source: 'built-in', hash: roleDefinitionHash(defaults.developer), chars: defaults.developer.length },
      reviewer: { source: 'global', mode: 'replace', hash: roleDefinitionHash(definition('review')), chars: definition('review').length },
      fixer: { source: 'project', hash: roleDefinitionHash(definition('project fixer')), chars: definition('project fixer').length },
      plan: { source: 'global', mode: 'append', follows: 'architect', hash: roleDefinitionHash(effective.architect!), chars: effective.architect!.length },
      assess: { source: 'built-in', follows: 'developer', hash: roleDefinitionHash(defaults.developer), chars: defaults.developer.length },
      decider: { source: 'loop', hash: roleDefinitionHash('Pick the next step.'), chars: 19 },
    })
    expect(facts.architect!.hash).toMatch(/^[a-f0-9]{12}$/)
    expect(facts.architect!.hash).not.toBe(roleDefinitionHash(defaults.architect))
  })
  it('flags a short project text standing in for a built-in role and an implausible stored replacement', () => {
    const tiny = { architect: { mode: 'replace' as const, text: 'tiny' } }
    const facts = describeRoleDefinitions({ definitions: { architect: effectiveRuntimeRolePrompts(defaults, tiny).architect, developer: 'Just do it' }, defaults, overrides: tiny, ownSource: () => 'project' })
    expect(facts.architect).toMatchObject({ source: 'global', mode: 'append', flag: 'implausible-replacement' })
    expect(facts.developer).toMatchObject({ source: 'project', flag: 'short-definition', chars: 10 })
  })
  it('renders one operator-readable line', () => {
    const facts = describeRoleDefinitions({ definitions: { architect: effective.architect, developer: effective.developer, reviewer: effective.reviewer, plan: effective.architect, fixer: 'Just fix' }, defaults, overrides, ownSource: () => 'loop' })
    expect(formatRoleDefinitionFacts(facts)).toBe([
      `architect: overridden (global, addition) ${facts.architect!.hash}`,
      `developer: built-in ${facts.developer!.hash}`,
      `reviewer: overridden (global, full replacement) ${facts.reviewer!.hash}`,
      `plan: overridden (global, addition) as architect ${facts.plan!.hash}`,
      `fixer: own definition (loop, only 8 characters: it replaces the whole built-in definition) ${facts.fixer!.hash}`,
    ].join('; '))
  })
  it('reads stored facts tolerantly', () => {
    expect(readRoleDefinitionFacts(null)).toBeNull()
    expect(readRoleDefinitionFacts({ architect: { source: 'global', mode: 'append', hash: 'abc123abc123', chars: 40, extra: 1 }, broken: 'x', other: { source: 'built-in' } }))
      .toEqual({ architect: { source: 'global', mode: 'append', hash: 'abc123abc123', chars: 40 } })
  })
})

describe('recorded with the run', () => {
  it('freezes the facts in the run metadata that the loop-run payload returns', () => {
    const db = initDb(':memory:')
    createLoopRun(db, { id: 'run', projectId: 'p', loopId: 'loop', ticketIds: [1], railIndex: 0, iterationLimit: 5, startedAt: '2026-12-09T10:00:00.000Z' })
    const request = { runId: 'run', projectId: 'p', loopId: 'loop', cwd: home, graph: { nodes: [], edges: [], config: {} }, provider: 'test', model: 'test' } as unknown as LoopRunRequest
    saveDefinitionRun(db, 'run', { request, source: 'definition' })
    const roleDefinitions = describeRoleDefinitions({ definitions: { architect: added(defaults.architect, 'More care') }, defaults, overrides: { architect: { mode: 'append', text: 'More care' } }, ownSource: () => 'loop' })
    // What the bridge hands to `onPrepared` (the run store keeps every prepared field).
    const prepared = { contextPath: path.join(home, 'desktop-context.json'), definitionHash: 'a'.repeat(64), roleDefinitions }
    saveDefinitionRun(db, 'run', prepared)
    const row = getLoopRun(db, 'run')!
    expect(readRoleDefinitionFacts(JSON.parse(row.runtime_metadata_json!).roleDefinitions)).toEqual(roleDefinitions)
    expect((readDefinitionRun(db, 'run')!.metadata as unknown as { roleDefinitions: unknown }).roleDefinitions).toEqual(roleDefinitions)
    // Frozen like the rest of the launch identity: the same facts are accepted again, different ones are not.
    expect(() => saveDefinitionRun(db, 'run', prepared)).not.toThrow()
    expect(() => saveDefinitionRun(db, 'run', { roleDefinitions: { architect: { ...roleDefinitions.architect!, hash: 'ffffffffffff' } } } as never)).toThrow('Frozen Core metadata cannot change: roleDefinitions')
  })
})
