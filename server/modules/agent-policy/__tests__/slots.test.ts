import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findUnwrappedSlotCommand, slotGuidanceReason, type SlotPolicyClass } from '../domain/slots'
import { evaluateGuidance } from '../domain/rules'
import { runPolicyHook, type HookEnvironment } from '../hook/policy-hook'
import { POLICY_HOOK_SOURCE } from '../hook/policy-hook-bundle.generated'
import { slotLedgerFor, slotLedgerPath } from '../../../shared/execution-slots'

// Stack-neutral samples: the project's own declaration is the only list of
// commands, so the tool names here are invented.
const classes: SlotPolicyClass[] = [
  { name: 'heavy', commands: ['heavy-build', 'grind'], match: [] },
  { name: 'suite', commands: [], match: ['task-runner test*', '*/run-all --full*'] },
]
const HOME = '/home/me'
const hit = (script: string) => findUnwrappedSlotCommand(script, classes, HOME)

describe('execution-slot steering (stack-neutral)', () => {
  it.each([
    ['a declared command', 'heavy-build all', ['heavy'], 'heavy-build all'],
    ['a declared command by path', '/opt/tools/heavy-build --jobs 4', ['heavy'], '/opt/tools/heavy-build --jobs 4'],
    ['behind assignments and wrappers', 'FOO=1 nice -n 5 timeout 600 grind data', ['heavy'], 'grind data'],
    ['after a cd in a sequence', 'cd packages/core && heavy-build', ['heavy'], 'heavy-build'],
    ['inside a shell script', `bash -lc 'heavy-build "a b"'`, ['heavy'], `heavy-build 'a b'`],
    ['inside eval', 'eval grind now', ['heavy'], 'grind now'],
    ['in a command substitution', 'echo $(grind count)', ['heavy'], 'grind count'],
    ['in a loop body', 'for d in a b; do heavy-build $d; done', ['heavy'], 'heavy-build $d'],
    ['a command line pattern', 'task-runner test --all', ['suite'], 'task-runner test --all'],
    ['a pattern on a path', './scripts/run-all --full --ci', ['suite'], './scripts/run-all --full --ci'],
    ['a Windows executable name', 'heavy-build.exe all', ['heavy'], 'heavy-build.exe all'],
  ])('turns back %s', (_label, script, expected, shown) => {
    expect(hit(script)).toEqual({ classes: expected, command: shown })
  })

  it.each([
    ['the wrapper', 'sr-slot run heavy -- heavy-build all'],
    ['the wrapper by its path', '~/.specrails/bin/sr-slot run heavy -- heavy-build'],
    ['the wrapper through its variable', '"$SPECRAILS_SLOT" run heavy -- grind data'],
    ['Core\'s own command', 'specrails-core slot run heavy -- heavy-build'],
    ['a wrapped shell script', `sr-slot run heavy -- sh -c 'heavy-build && grind'`],
    ['a mention in an argument', 'echo heavy-build && git commit -m "grind it"'],
    ['an unrelated command', 'task-runner lint'],
    ['an empty script', '   '],
  ])('lets %s through', (_label, script) => {
    expect(hit(script)).toBeNull()
  })

  it('reads every unwrapped command, also after a wrapped one', () => {
    expect(hit('sr-slot run heavy -- heavy-build && grind more')).toEqual({ classes: ['heavy'], command: 'grind more' })
    // A substitution runs before the wrapper takes its slot.
    expect(hit('sr-slot run heavy -- tool $(heavy-build version)')).toEqual({ classes: ['heavy'], command: 'heavy-build version' })
  })

  it('names every class a command takes and the wrapped form to run', () => {
    const both = findUnwrappedSlotCommand('task-runner test all', [...classes, { name: 'gpu', commands: ['task-runner'], match: [] }], HOME)!
    expect(both.classes).toEqual(['suite', 'gpu'])
    expect(slotGuidanceReason(both)).toContain('`sr-slot run suite,gpu -- task-runner test all`')
  })

  it('steers through evaluateGuidance in any session (background too), and not without classes', () => {
    const guidance = evaluateGuidance('Bash', { command: 'heavy-build', run_in_background: true }, { home: HOME, slotClasses: classes })
    expect(guidance).toMatchObject({ guidance: 'execution-slot' })
    expect(guidance!.reason).toContain('sr-slot run heavy -- heavy-build')
    expect(evaluateGuidance('Bash', { command: 'heavy-build' }, { home: HOME })).toBeNull()
    expect(evaluateGuidance('Read', { file_path: 'heavy-build' }, { home: HOME, slotClasses: classes })).toBeNull()
    // Busy-waiting in an interactive session is still answered first.
    expect(evaluateGuidance('Bash', { command: 'while true; do sleep 10; done' }, { home: HOME, interactive: true, slotClasses: classes })).toMatchObject({ guidance: 'busy-wait' })
  })
})

describe('the hook reads the classes from the host ledger', () => {
  const ledger = JSON.stringify(slotLedgerFor('web', [{ name: 'heavy', capacity: 1, scope: 'machine', commands: ['heavy-build'] }]))
  const environment = (env: Record<string, string>): HookEnvironment => ({
    argv: ['--specrails-home', HOME], env, home: HOME, tmpdir: '/tmp',
    fs: { readFile: (p) => (p === slotLedgerPath(HOME, 'web') ? ledger : null), realpath: () => null, isDir: () => false, exists: () => false },
  })
  const payload = (command: string) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: '/work/run' })

  it('answers agent-facing guidance (no person-facing message, nothing spooled) for the session\'s scope', () => {
    const result = runPolicyHook(payload('heavy-build all'), environment({ SPECRAILS_SLOT_SCOPE: 'web', CLAUDE_PROJECT_DIR: '/work/run' }))
    expect(result.report).toBeNull()
    const out = JSON.parse(result.output)
    expect(out.systemMessage).toBeUndefined()
    expect(out.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' })
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('sr-slot run heavy -- heavy-build all')
  })

  it('stays out of the way without a scope, with another scope, or for wrapped commands', () => {
    expect(runPolicyHook(payload('heavy-build'), environment({})).output).toBe('{}')
    expect(runPolicyHook(payload('heavy-build'), environment({ SPECRAILS_SLOT_SCOPE: 'api' })).output).toBe('{}')
    expect(runPolicyHook(payload('heavy-build'), environment({ SPECRAILS_SLOT_SCOPE: '../x' })).output).toBe('{}')
    expect(runPolicyHook(payload('sr-slot run heavy -- heavy-build'), environment({ SPECRAILS_SLOT_SCOPE: 'web' })).output).toBe('{}')
  })

  it('keeps the deny list first', () => {
    const result = runPolicyHook(payload('heavy-build && git push --force origin x'), environment({ SPECRAILS_SLOT_SCOPE: 'web' }))
    expect(result.report?.rule).toBe('git-force-push')
  })
})

describe('the bundled hook (the file Claude runs)', () => {
  let dir: string
  beforeAll(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-policy-slots-')))
    const file = slotLedgerPath(dir, 'web')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(slotLedgerFor('web', [{ name: 'heavy', capacity: 1, scope: 'machine', commands: ['heavy-build'] }])))
    fs.writeFileSync(path.join(dir, 'hook.cjs'), POLICY_HOOK_SOURCE)
  })
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('turns back an unwrapped command of a declared class', () => {
    const result = spawnSync(process.execPath, [path.join(dir, 'hook.cjs'), '--specrails-home', dir], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'heavy-build' }, cwd: dir }),
      env: { PATH: process.env.PATH ?? '', HOME: dir, CLAUDE_PROJECT_DIR: dir, SPECRAILS_SLOT_SCOPE: 'web' },
      encoding: 'utf8',
      timeout: 10_000,
    })
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason).toContain('sr-slot run heavy -- heavy-build')
  })
})
