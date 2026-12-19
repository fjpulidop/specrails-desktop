import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findDetachedLaunch } from '../domain/detached'
import { evaluateGuidance } from '../domain/rules'
import { parsePolicyDenial } from '../domain/denial'
import { POLICY_HOOK_SOURCE } from '../hook/policy-hook-bundle.generated'
import { markInteractiveRunDirectory } from '../adapters/install'

const HOME = '/Users/dev'
const detached = (command: string) => findDetachedLaunch(command, HOME)

describe('findDetachedLaunch: a process left running after the command ends (stack-neutral)', () => {
  it.each([
    // The shape an agent used to start an app it then told the person about.
    ['(nohup npx vite --host 127.0.0.1 --port 5173 > /tmp/vite.log 2>&1 &) ; sleep 4; cat /tmp/vite.log; curl -sI http://127.0.0.1:5173 | head -1', 'detacher'],
    ['nohup ./server --port 8080 &', 'detacher'],
    ['setsid -f python -m http.server 8000', 'detacher'],
    ['./watch.sh & disown', 'detacher'],
    ['cd app && FOO=1 env nohup make serve > out.log 2>&1 &', 'detacher'],
    ['bash -c "nohup cargo run &"', 'detacher'],
    // Backgrounded and never waited for or stopped: it outlives the call.
    ['npm run dev > dev.log 2>&1 & sleep 3 && curl -s localhost:3000', 'background'],
    ['python3 -m http.server 9000 &', 'background'],
    ['cd web; ./gradlew bootRun &\nsleep 10', 'background'],
    ['sh -c "rails server &"', 'background'],
  ])('%s → %s', (command, kind) => {
    expect(detached(command)).toBe(kind)
  })

  it.each([
    // Work in parallel that the command itself waits for.
    'npm run lint & npm run typecheck & wait',
    'build_a & build_b; wait',
    // A server started for a check and stopped by the same command.
    'npx vite --port 5199 & pid=$!; sleep 3; curl -s localhost:5199 >/dev/null; kill $pid',
    'trap "kill 0" EXIT; ./server & sleep 2; ./e2e.sh',
    'python3 -m http.server 9000 & sleep 1; curl -s localhost:9000; pkill -f http.server',
    // Bounded: it ends by itself.
    'timeout 30 ./server &',
    // No background at all; && is not &; redirects are not backgrounding.
    'npm test && npm run build',
    'make test > out.log 2>&1',
    'cmd &> all.log',
    'echo "a & b"',
    "grep -n 'nohup' scripts/start.sh",
    'cat <<EOF > notes.md\nrun it with nohup ./server &\nEOF',
  ])('%s → nothing', (command) => {
    expect(detached(command)).toBeNull()
  })
})

describe('evaluateGuidance: detached processes', () => {
  const facts = { home: HOME, interactive: true }
  const launch = 'nohup npx vite --port 5173 > /tmp/v.log 2>&1 &'

  it('turns back a detached launch in a build, with the way to start it where the person sees it', () => {
    const guidance = evaluateGuidance('Bash', { command: launch }, facts)
    expect(guidance?.guidance).toBe('detached-process')
    expect(guidance?.reason).toContain('specrails_system background')
    expect(guidance?.reason).toContain('confirmed: true')
    expect(guidance?.reason).toContain('Processes')
    // Agent-facing only: no deny-list marker, no mission row, no audit entry.
    expect(parsePolicyDenial(`PreToolUse:Bash hook error: ${guidance!.reason}`, { fromHook: true })).toBeNull()
  })

  it('turns it back with the shell tool\'s background option too: it would outlive the session all the same', () => {
    expect(evaluateGuidance('Bash', { command: launch, run_in_background: true }, facts)?.guidance).toBe('detached-process')
  })

  it('leaves a command that only takes a while to the background option, and a headless run alone', () => {
    expect(evaluateGuidance('Bash', { command: 'npm run build', run_in_background: true }, facts)).toBeNull()
    expect(evaluateGuidance('Bash', { command: launch }, { home: HOME })).toBeNull()
    expect(evaluateGuidance('Bash', { command: launch }, { home: HOME, interactive: false })).toBeNull()
  })

  it('names no engine, tool or project path in its advice', () => {
    const reason = evaluateGuidance('Bash', { command: launch }, facts)!.reason
    expect(reason).not.toMatch(/vite|npm|npx|node|python|gradle|cargo|tetris/i)
  })
})

describe('the bundled hook turns a detached launch back once the directory is a build', () => {
  let dir: string
  let home: string
  let run: string
  let script: string

  beforeAll(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-detached-')))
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

  it('answers with the way to start it in Processes, and never spools it', () => {
    const command = '(nohup ./server > /tmp/s.log 2>&1 &) ; sleep 2'
    expect(JSON.parse(invoke({ command }).stdout)).toEqual({})
    markInteractiveRunDirectory(run, true, home)
    const out = JSON.parse(invoke({ command }).stdout)
    expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' })
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('specrails_system background')
    expect(out.hookSpecificOutput.permissionDecisionReason).not.toContain('[specrails-policy:')
    expect(fs.existsSync(path.join(home, '.specrails', 'agent-policy', 'denials'))).toBe(false)
    expect(JSON.parse(invoke({ command: 'npm test & npm run lint & wait' }).stdout)).toEqual({})
    markInteractiveRunDirectory(run, false, home)
  })
})
