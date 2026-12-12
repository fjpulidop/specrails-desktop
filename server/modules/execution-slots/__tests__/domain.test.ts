import { describe, expect, it } from 'vitest'
import {
  ExecutionSlotsValidationError,
  parseSlotLedger,
  readExecutionSlotsSetting,
  slotGlobMatches,
  slotLedgerFor,
  slotLedgerPath,
} from '../../../shared/execution-slots'
import {
  HEAVY_SLOT_PRESET,
  SLOT_PERSONA_LINE,
  SlotReleaseError,
  parseExecutionSlotsSetting,
  parseOwnerRecord,
  parseSlotReleaseRequest,
  projectClassState,
  shimCommands,
  slotDeclarations,
  slotLabel,
  slotRoleNote,
  slotTurnNote,
  snapshotFingerprint,
  snapshotForProject,
  withSlotEnvironment,
  type SlotLivenessProbes,
} from '../domain'

const probes = (alive: number[], groups: number[] = [], platform: NodeJS.Platform = 'darwin'): SlotLivenessProbes => ({
  host: 'this-host', platform, pidAlive: (pid) => alive.includes(pid), groupAlive: (pgid) => groups.includes(pgid),
})

describe('executionSlots setting', () => {
  it('is off by default: null, undefined and [] read as no class', () => {
    expect(parseExecutionSlotsSetting(null)).toEqual([])
    expect(parseExecutionSlotsSetting(undefined)).toEqual([])
    expect(parseExecutionSlotsSetting([])).toEqual([])
  })

  it('accepts the heavy preset and normalises a full class', () => {
    expect(parseExecutionSlotsSetting([HEAVY_SLOT_PRESET])).toEqual([{ name: 'heavy', capacity: 1, scope: 'machine' }])
    expect(parseExecutionSlotsSetting([{ name: ' gpu-jobs ', capacity: 2, commands: ['tool-a', ' tool-a ', 'tool_b', ''], match: ['run suite *', ' '], maxWaitSec: 600 }]))
      .toEqual([{ name: 'gpu-jobs', capacity: 2, scope: 'project', commands: ['tool-a', 'tool_b'], match: ['run suite *'], maxWaitSec: 600 }])
    // Empty lists and null optional values are dropped.
    expect(parseExecutionSlotsSetting([{ name: 'a', capacity: 1, commands: [], match: null, maxWaitSec: null }])).toEqual([{ name: 'a', capacity: 1, scope: 'project' }])
  })

  it.each([
    ['not a list', { name: 'heavy' }, /must be a list/],
    ['a bad name', [{ name: 'Heavy Work', capacity: 1 }], /name must use lowercase/],
    ['capacity 0', [{ name: 'a', capacity: 0 }], /capacity must be an integer from 1 to 16/],
    ['capacity 17', [{ name: 'a', capacity: 17 }], /capacity/],
    ['a fractional capacity', [{ name: 'a', capacity: 1.5 }], /capacity/],
    ['an unknown scope', [{ name: 'a', capacity: 1, scope: 'global' }], /scope must be/],
    ['an unknown key', [{ name: 'a', capacity: 1, label: 'x' }], /unknown keys: label/],
    ['a duplicate name', [{ name: 'a', capacity: 1 }, { name: 'a', capacity: 2 }], /declares "a" twice/],
    ['a command with a path', [{ name: 'a', capacity: 1, commands: ['./bin/tool'] }], /not a command name/],
    ['a command with spaces', [{ name: 'a', capacity: 1, commands: ['tool run'] }], /not a command name/],
    ['the wrapper as a command', [{ name: 'a', capacity: 1, commands: ['sr-slot'] }], /reserved/],
    ['a multi-line pattern', [{ name: 'a', capacity: 1, match: ['a\nb'] }], /one line/],
    ['a negative wait', [{ name: 'a', capacity: 1, maxWaitSec: -1 }], /maxWaitSec/],
    ['a fractional wait', [{ name: 'a', capacity: 1, maxWaitSec: 1.5 }], /maxWaitSec/],
    ['seventeen classes', Array.from({ length: 17 }, (_, index) => ({ name: `c${index}`, capacity: 1 })), /at most 16/],
  ])('rejects %s', (_label, value, message) => {
    expect(() => parseExecutionSlotsSetting(value)).toThrow(ExecutionSlotsValidationError)
    expect(() => parseExecutionSlotsSetting(value)).toThrow(message)
  })

  it('reads a stored value that no longer parses as no class', () => {
    expect(readExecutionSlotsSetting(null)).toEqual([])
    expect(readExecutionSlotsSetting('not json')).toEqual([])
    expect(readExecutionSlotsSetting('[{"name":"BAD","capacity":1}]')).toEqual([])
    expect(readExecutionSlotsSetting('[{"name":"ok","capacity":3,"scope":"machine"}]')).toEqual([{ name: 'ok', capacity: 3, scope: 'machine' }])
  })
})

describe('command-line globs', () => {
  it('matches the whole line, * across spaces and slashes, ? one character, the rest literally', () => {
    expect(slotGlobMatches('run suite *', 'run suite all --verbose')).toBe(true)
    expect(slotGlobMatches('run suite *', 'please run suite all')).toBe(false)
    expect(slotGlobMatches('*/tool build', '/opt/x/tool build')).toBe(true)
    expect(slotGlobMatches('task-?', 'task-1')).toBe(true)
    expect(slotGlobMatches('task-?', 'task-12')).toBe(false)
    expect(slotGlobMatches('a.b(c)', 'a.b(c)')).toBe(true)
    expect(slotGlobMatches('a.b(c)', 'axb(c)')).toBe(false)
  })
})

describe('the host ledger', () => {
  it('records each class with its key and round-trips through the tolerant reader', () => {
    const ledger = slotLedgerFor('shop-api', [{ name: 'heavy', capacity: 1, scope: 'machine' }, { name: 'e2e', capacity: 2, scope: 'project', commands: ['suite-runner'], match: ['run e2e*'], maxWaitSec: 30 }])
    expect(ledger.classes.map((entry) => entry.key)).toEqual(['machine/heavy', 'shop-api/e2e'])
    expect(parseSlotLedger(JSON.stringify(ledger))).toEqual(ledger)
    expect(parseSlotLedger('{"v":2}')).toBeNull()
    expect(parseSlotLedger(null)).toBeNull()
    expect(parseSlotLedger('{"v":1,"slug":"x","classes":[{"name":"BAD"},{"name":"ok","commands":[1,"t"]}]}')?.classes).toEqual([
      { name: 'ok', key: 'x/ok', scope: 'project', capacity: 1, commands: ['t'], match: [] },
    ])
    expect(slotLedgerPath('/home/me/', 'shop-api')).toBe('/home/me/.specrails/bin/projects/shop-api/.slot-classes.json')
  })
})

describe('declarations', () => {
  it('keeps a project class to its project and merges a shared machine class strictly', () => {
    const declarations = slotDeclarations([
      { slug: 'web', classes: [{ name: 'heavy', capacity: 2, scope: 'machine', maxWaitSec: 900 }, { name: 'e2e', capacity: 1, scope: 'project' }] },
      { slug: 'api', classes: [{ name: 'heavy', capacity: 1, scope: 'machine' }, { name: 'e2e', capacity: 3, scope: 'project', maxWaitSec: 60 }] },
    ])
    expect(declarations).toEqual([
      { key: 'api/e2e', scope: 'api', name: 'e2e', capacity: 3, maxWaitSec: 60, declaredBy: ['api'] },
      { key: 'machine/heavy', scope: 'machine', name: 'heavy', capacity: 1, maxWaitSec: 900, declaredBy: ['web', 'api'] },
      { key: 'web/e2e', scope: 'web', name: 'e2e', capacity: 1, declaredBy: ['web'] },
    ])
  })

  it('gives each command one shim with every class that names it', () => {
    expect(shimCommands([
      { name: 'b', capacity: 1, scope: 'project', commands: ['tool', 'other'] },
      { name: 'a', capacity: 1, scope: 'machine', commands: ['tool'] },
      { name: 'c', capacity: 1, scope: 'project', match: ['x *'] },
    ])).toEqual([{ command: 'other', classes: ['b'] }, { command: 'tool', classes: ['a', 'b'] }])
  })
})

describe('agent environment', () => {
  const input = { slug: 'web', label: 'Web · run 12', binDir: '/h/.specrails/bin', projectBinDir: '/h/.specrails/bin/projects/web', wrapper: '/h/.specrails/bin/sr-slot', delimiter: ':' }

  it('puts the project shims, then the wrapper, first on PATH and names scope, wrapper and label', () => {
    const env = withSlotEnvironment({ PATH: '/usr/bin:/bin', HOME: '/h' }, input)
    expect(env).toEqual({
      HOME: '/h',
      PATH: '/h/.specrails/bin/projects/web:/h/.specrails/bin:/usr/bin:/bin',
      SPECRAILS_SLOT: '/h/.specrails/bin/sr-slot',
      SPECRAILS_SLOT_SCOPE: 'web',
      SPECRAILS_SLOT_LABEL: 'Web · run 12',
    })
    // Idempotent: applying twice changes nothing.
    expect(withSlotEnvironment(env, input)).toEqual(env)
  })

  it('keeps Windows\' Path spelling and separator', () => {
    const env = withSlotEnvironment({ Path: 'C:\\Windows;C:\\Tools' }, { ...input, binDir: 'C:\\h\\bin', projectBinDir: 'C:\\h\\bin\\projects\\web', wrapper: 'C:\\h\\bin\\sr-slot.cmd', delimiter: ';' })
    expect(env.Path).toBe('C:\\h\\bin\\projects\\web;C:\\h\\bin;C:\\Windows;C:\\Tools')
    expect(env.PATH).toBeUndefined()
  })

  it('bounds the holder label to one line', () => {
    expect(slotLabel('My\nProject', 'run\t#7')).toBe('My Project · run #7')
    expect(slotLabel('', null)).toBe('Specrails')
    expect(slotLabel('p', 'x'.repeat(300)).length).toBe(120)
  })
})

describe('what agents read', () => {
  it('costs nothing without classes', () => {
    expect(slotTurnNote([])).toBeNull()
    expect(slotRoleNote([])).toBeNull()
  })

  it('lists each class with its commands and patterns in one line', () => {
    const classes = [
      { name: 'heavy', capacity: 1, scope: 'machine' as const },
      { name: 'e2e', capacity: 1, scope: 'project' as const, commands: ['suite-runner'], match: ['run e2e *'] },
    ]
    expect(slotTurnNote(classes)).toBe('Slots: heavy=any heavy command; e2e=suite-runner,"run e2e *"')
    expect(slotRoleNote(classes)).toContain('`sr-slot run <class> -- <command>`')
    expect(slotRoleNote(classes)).toContain('e2e=suite-runner,"run e2e *"')
    expect(SLOT_PERSONA_LINE).toContain('sr-slot run <class> -- <command>')
  })
})

describe('live state', () => {
  it('judges holders and waiters as Core does', () => {
    const reading = {
      declaration: { scope: 'machine', name: 'heavy', capacity: 2 },
      slots: [
        { slot: 1, owner: { pid: 20, host: 'this-host', since: 's2', childPid: 21, pgid: 21 }, ageMs: 10 },
        { slot: 0, owner: { pid: 10, host: 'this-host', since: 's1', label: 'web · run 3' }, ageMs: 10 },
        { slot: 2, owner: null, ageMs: 1_000 },
        { slot: 3, owner: null, ageMs: 60_000 },
        { slot: 4, owner: { pid: 30, host: 'other-host', since: 's4' }, ageMs: 10 },
      ],
      tickets: [
        { name: '000000000000002-0000000041-000001.json', record: { pid: 41, host: 'this-host', since: 't2' }, ageMs: 1 },
        { name: '000000000000001-0000000040-000001.json', record: { pid: 40, host: 'this-host', since: 't1', label: 'api' }, ageMs: 1 },
        { name: '000000000000003-0000000042-000001.json', record: { pid: 42, host: 'this-host', since: 't3' }, ageMs: 1 },
        { name: 'broken.json', record: null, ageMs: 1 },
      ],
    }
    // pid 20 is gone but its command's group (21) lives: the slot stays held.
    const state = projectClassState(reading, probes([10, 40, 42], [21]))
    expect(state.holders).toEqual([
      { slot: 0, state: 'held', pid: 10, host: 'this-host', since: 's1', label: 'web · run 3' },
      { slot: 1, state: 'held', pid: 20, host: 'this-host', since: 's2' },
      { slot: 2, state: 'pending' },
      { slot: 3, state: 'stale' },
      { slot: 4, state: 'held', pid: 30, host: 'other-host', since: 's4' },
    ])
    expect(state.queue).toEqual([
      { position: 1, state: 'waiting', pid: 40, since: 't1', label: 'api' },
      { position: null, state: 'stale', pid: 41, since: 't2' },
      { position: 2, state: 'waiting', pid: 42, since: 't3' },
    ])
    // Windows: no process groups, the command itself counts.
    expect(projectClassState({ ...reading, slots: [reading.slots[0]!] }, probes([21], [], 'win32')).holders[0]!.state).toBe('held')
  })

  it('parses owner records tolerantly', () => {
    expect(parseOwnerRecord('{"pid":3,"host":"h","since":"x","token":"ab","childPid":0}')).toEqual({ pid: 3, host: 'h', since: 'x', token: 'ab' })
    expect(parseOwnerRecord('{"pid":-1,"host":"h"}')).toBeNull()
    expect(parseOwnerRecord('nope')).toBeNull()
  })

  it('narrows a snapshot to one project and fingerprints only what changes the view', () => {
    const snapshot = { available: true, classes: [
      { key: 'machine/heavy', scope: 'machine', name: 'heavy', capacity: 1, declared: true, projects: ['p1', 'p2'], holders: [], queue: [] },
      { key: 'web/e2e', scope: 'web', name: 'e2e', capacity: 1, declared: true, projects: ['p2'], holders: [], queue: [] },
    ] }
    expect(snapshotForProject(snapshot, 'p1').classes.map((entry) => entry.key)).toEqual(['machine/heavy'])
    expect(snapshotFingerprint(snapshot)).toBe(snapshotFingerprint(structuredClone(snapshot)))
    const busy = structuredClone(snapshot)
    busy.classes[0]!.holders = [{ slot: 0, state: 'held', pid: 3, since: 'x' }] as never
    expect(snapshotFingerprint(busy)).not.toBe(snapshotFingerprint(snapshot))
  })
})

describe('release requests', () => {
  it('reads stale and force requests and refuses anything else', () => {
    expect(parseSlotReleaseRequest({ mode: 'stale' })).toEqual({ mode: 'stale', confirmed: false })
    expect(parseSlotReleaseRequest({ mode: 'force', class: 'machine/heavy', slot: 0, pid: 12, confirmed: true })).toEqual({ mode: 'force', key: 'machine/heavy', slot: 0, pid: 12, confirmed: true })
    for (const body of [null, { mode: 'all' }, { mode: 'force', class: 'heavy', slot: 0, pid: 1 }, { mode: 'force', class: 'machine/heavy', slot: -1, pid: 1 }, { mode: 'force', class: 'machine/heavy', slot: 0, pid: 0 }]) {
      expect(() => parseSlotReleaseRequest(body)).toThrow(SlotReleaseError)
    }
  })
})
