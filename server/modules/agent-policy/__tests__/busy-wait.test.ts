import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { durationSeconds, findBusyWait } from '../domain/busy-wait'
import { evaluateGuidance } from '../domain/rules'
import { parsePolicyDenial } from '../domain/denial'
import { parseRunProfile, runProfileFile } from '../domain/run-profile'
import { POLICY_HOOK_SOURCE } from '../hook/policy-hook-bundle.generated'
import { markInteractiveRunDirectory } from '../adapters/install'

const HOME = '/Users/dev'
const busy = (command: string) => findBusyWait(command, HOME)

describe('findBusyWait: real command shapes from long agent sessions (stack-neutral)', () => {
  it.each([
    // Waiting for another process to end (any program; the name is only data).
    [`until [ "$(ps aux | grep -c '[b]ot.gd')" = "0" ]; do sleep 5; done; echo finished`, 'process-poll'],
    ['while pgrep -f "vite build" > /dev/null; do sleep 2; done', 'process-poll'],
    ['while kill -0 "$PID" 2>/dev/null; do sleep 1; done && cat out.log', 'process-poll'],
    ['for i in $(seq 1 60); do pgrep -x gradle || break; sleep 1; done', 'process-poll'],
    // Readiness waits in the foreground.
    ['until curl -sf http://localhost:3000/health; do sleep 5; done', 'loop'],
    ['while ! nc -z localhost 5432; do sleep 0.5; done && npm test', 'loop'],
    ['while true; do if [ -f target/release/app ]; then break; fi; sleep 10; done', 'loop'],
    ['while sleep 30; do ls -la dist/; done', 'loop'],
    ['until [ -s results.json ]\ndo\n  sleep 3\ndone\ncat results.json', 'loop'],
    ['timeout 600 bash -c "until docker compose ps | grep -q healthy; do sleep 5; done"', 'loop'],
    ['bash -c \'while ! grep -q "Listening" server.log; do sleep 1; done\'', 'loop'],
    ['for attempt in 1 2 3 4 5 6 7 8 9 10; do curl -s localhost:8080 && break; sleep 30; done', 'loop'],
    // Long foreground sleeps and manual poll steps.
    ['sleep 120', 'long-sleep'],
    ['sleep 2m && cat build.log', 'long-sleep'],
    ['sleep 1m 30s; tail -5 out.log', 'long-sleep'],
    ['sleep 20; ps aux | grep -i "[p]ytest"', 'process-poll'],
    ['sleep 15 && pgrep -fl cargo', 'process-poll'],
  ])('%s → %s', (command, kind) => {
    expect(busy(command)).toEqual({ kind })
  })

  it.each([
    'sleep 1 && curl -s http://localhost:5173',
    'npm run build && sleep 2 && open dist/index.html',
    'sleep 0.3; echo done',
    'for i in 1 2 3; do curl -sf localhost:8000/health && break; sleep 1; done',
    'for f in src/*.ts; do echo "$f"; done',
    'while read -r line; do echo "$line"; done < files.txt',
    'while IFS= read -r f; do wc -l "$f"; done < <(git ls-files)',
    'ps aux | grep node',
    'pgrep -fl server || echo none',
    'kill -0 1234 && echo alive',
    'timeout 30 bash -c "until curl -sf localhost:3000; do sleep 1; done"',
    'cat > wait.sh <<\'EOF\'\nwhile true; do sleep 1; done\nEOF\nchmod +x wait.sh',
    'go test ./... && cargo test && pytest -q',
    'echo "while true; do sleep 1; done"',
    'sleep $DELAY',
    'npm run dev & sleep 3 && curl -s localhost:5173 && kill %1',
  ])('allows %s', (command) => {
    expect(busy(command)).toBeNull()
  })

  it('reads durations like sleep does', () => {
    const word = (text: string) => ({ text, dynamic: false, globAt: -1 })
    expect(durationSeconds(word('5'))).toBe(5)
    expect(durationSeconds(word('0.5'))).toBe(0.5)
    expect(durationSeconds(word('2m'))).toBe(120)
    expect(durationSeconds(word('1h'))).toBe(3600)
    expect(durationSeconds(word('infinity'))).toBe(Number.POSITIVE_INFINITY)
    expect(durationSeconds(word('soon'))).toBeNull()
    expect(durationSeconds({ text: '$X', dynamic: true, globAt: -1 })).toBeNull()
  })

  it('never throws on malformed input', () => {
    for (const command of ['until', 'do done done', 'while (( ; do', '$(', '"unterminated', 'for', '`sleep 99']) {
      expect(() => busy(command)).not.toThrow()
    }
  })
})

describe('evaluateGuidance', () => {
  const facts = { home: HOME, interactive: true }
  const loop = 'until curl -sf localhost:3000; do sleep 2; done'

  it('steers a foreground busy wait in an interactive session, agent-facing only', () => {
    const guidance = evaluateGuidance('Bash', { command: loop }, facts)
    expect(guidance?.guidance).toBe('busy-wait')
    expect(guidance?.reason).toContain('background')
    expect(guidance?.reason).toContain('notified')
    // No deny-list marker: no mission row, no audit entry.
    expect(parsePolicyDenial(`PreToolUse:Bash hook error: ${guidance!.reason}`, { fromHook: true })).toBeNull()
  })

  it('lets the same command run in the background (the recommended form)', () => {
    expect(evaluateGuidance('Bash', { command: loop, run_in_background: true }, facts)).toBeNull()
  })

  it('never steers a headless run or another tool', () => {
    expect(evaluateGuidance('Bash', { command: loop }, { home: HOME })).toBeNull()
    expect(evaluateGuidance('Bash', { command: loop }, { home: HOME, interactive: false })).toBeNull()
    expect(evaluateGuidance('Read', { file_path: 'a.ts' }, facts)).toBeNull()
  })

  it('names no engine, tool or project path in its advice', () => {
    const reason = evaluateGuidance('Bash', { command: 'sleep 300' }, facts)!.reason
    expect(reason).not.toMatch(/godot|unity|xcode|gradle|npm|film|bot\.gd/i)
  })
})

describe('run profile and the bundled hook', () => {
  let dir: string
  let home: string
  let run: string
  let script: string

  beforeAll(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-busy-wait-')))
    home = path.join(dir, 'home')
    run = path.join(dir, 'run')
    fs.mkdirSync(run, { recursive: true })
    fs.mkdirSync(home, { recursive: true })
    script = path.join(dir, 'hook.cjs')
    fs.writeFileSync(script, POLICY_HOOK_SOURCE)
  })
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  const invoke = (input: unknown) => spawnSync(process.execPath, [script, '--specrails-home', home], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: input, tool_use_id: 'toolu_9', session_id: 's', cwd: run }),
    env: { PATH: process.env.PATH ?? '', HOME: home, CLAUDE_PROJECT_DIR: run },
    encoding: 'utf8',
    timeout: 10_000,
  })

  it('parses run profiles tolerantly', () => {
    expect(parseRunProfile(null)).toEqual({ interactive: false })
    expect(parseRunProfile('junk')).toEqual({ interactive: false })
    expect(parseRunProfile('{"interactive":true}')).toEqual({ interactive: true })
  })

  it('steers only once the directory is marked interactive, and never spools it', () => {
    const command = 'while ! test -f done.flag; do sleep 5; done'
    expect(JSON.parse(invoke({ command }).stdout)).toEqual({})

    markInteractiveRunDirectory(run, true, home)
    expect(fs.readFileSync(runProfileFile(home, run), 'utf8')).toContain('"interactive":true')
    const out = JSON.parse(invoke({ command }).stdout)
    expect(out.systemMessage).toBeUndefined()
    expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' })
    expect(out.hookSpecificOutput.permissionDecisionReason).not.toContain('[specrails-policy:')
    expect(fs.existsSync(path.join(home, '.specrails', 'agent-policy', 'denials'))).toBe(false)
    expect(JSON.parse(invoke({ command, run_in_background: true }).stdout)).toEqual({})
    expect(JSON.parse(invoke({ command: 'sleep 1 && ls' }).stdout)).toEqual({})

    markInteractiveRunDirectory(run, false, home)
    expect(fs.existsSync(runProfileFile(home, run))).toBe(false)
    expect(JSON.parse(invoke({ command }).stdout)).toEqual({})
  })
})
