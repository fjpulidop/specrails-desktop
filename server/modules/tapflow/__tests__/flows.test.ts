import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initDb } from '../../../db'
import { MOBILE_FLOWS_OUTSIDE_INTENT_KEY, initDesktopDb, setDesktopSetting } from '../../../desktop-db'
import { getBackgroundProcessLogs, listBackgroundProcesses } from '../../../transient-children'
import { flowDescription, flowFileName, isFlowFile, parseJUnitResults, stepLabels, summarizeFlow, withDescription, withName } from '../flows'
import { createFlows, createFlowsStore, runFlows } from '../adapters/flows'
import { createFlowsService, flowsRoot } from '../adapters/flows-service'
import { createMobileRunsStore } from '../adapters/mobile-runs-store'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const temp = () => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flows-'))); dirs.push(dir); return dir }

const FLOW = 'appId: com.example.todo\ntags: [smoke]\nsteps:\n  - launchApp\n  - tapOn: "Add task"\n  - inputText: "Milk"\n  - assertVisible: { label: "Milk", timeout: 5 }\n'
/** Tapflow's parser, as far as these tests need it: unknown top-level keys and steps are refused. */
const tapflowParser = async () => (yaml: string) => {
  if (/^description:/m.test(yaml)) throw new Error('undefined: unknown top-level keys: description')
  if (/- fly/.test(yaml)) throw new Error('undefined: steps[0]: unknown step "fly"')
  return {}
}

describe('flow rules', () => {
  it('names files, reads the description comment and summarizes the steps', () => {
    expect(flowFileName('Crear tarea')).toBe('crear-tarea.yaml')
    expect(flowFileName('../../etc/passwd')).toBe('etc-passwd.yaml')
    expect(flowFileName('***')).toBeNull()
    expect(isFlowFile('add-task.yaml') && !isFlowFile('../x.yaml') && !isFlowFile('a/b.yaml')).toBe(true)
    const text = withDescription(withName(FLOW, 'Add task'), 'Adds a task and sees it in the list')
    expect(text.startsWith('# Adds a task and sees it in the list\nname: "Add task"\n')).toBe(true)
    expect(flowDescription(text)).toBe('Adds a task and sees it in the list')
    // Saving again replaces the description, never stacks it.
    expect(flowDescription(withDescription(text, 'Another'))).toBe('Another')
    expect(withName(text, 'Other')).toBe(text)
    expect(stepLabels([ 'launchApp', { tapOn: 'Add task' }, { tapOn: { id: 'save' } }, { swipe: { direction: 'up' } } ])).toEqual(['launchApp', 'tapOn “Add task”', 'tapOn “save”', 'swipe “up”'])
    expect(summarizeFlow('add-task.yaml', text)).toMatchObject({ name: 'Add task', appId: 'com.example.todo', tags: ['smoke'], steps: ['launchApp', 'tapOn “Add task”', 'inputText “Milk”', 'assertVisible “Milk”'], error: null })
    expect(summarizeFlow('bad.yaml', 'steps: [').error).toMatch(/Not valid YAML/)
  })

  it('reads each flow\'s outcome from the JUnit report', () => {
    const xml = `<testsuite><testcase name="Add task" classname="x"><system-out>ok</system-out></testcase>
      <testcase name="Login &amp; out" classname="x"><failure message="Not visible: &quot;Orders&quot;">log</failure></testcase>
      <testcase name="Old" classname="x"><skipped message="not for this build"/></testcase>
      <testcase name="Lost" classname="x"><error message="device gone"/></testcase></testsuite>`
    expect(parseJUnitResults(xml)).toEqual([
      { name: 'Add task', status: 'passed', detail: null },
      { name: 'Login & out', status: 'failed', detail: 'Not visible: "Orders"' },
      { name: 'Old', status: 'skipped', detail: null },
      { name: 'Lost', status: 'failed', detail: 'device gone' },
    ])
  })
})

describe('flows on disk', () => {
  it('[spec:mobile-flows/agent-manages-flows] saves (validated, named, described), lists, overwrites and deletes flows in .tapflow/flows', async () => {
    const root = temp()
    const flows = createFlows({ loadParser: tapflowParser })
    expect(flows.list(root, new Map())).toEqual([])
    expect(await flows.save(root, { name: 'Add task', yaml: FLOW, description: 'Adds a task' })).toEqual({ ok: true, file: 'add-task.yaml', created: true })
    expect(fs.readFileSync(path.join(root, '.tapflow/flows/add-task.yaml'), 'utf8')).toMatch(/^# Adds a task\nname: "Add task"\n/)
    // The same name (any case) overwrites the same file.
    expect(await flows.save(root, { name: 'Add Task', yaml: FLOW.replace('appId', 'name: Add task\nappId'), description: 'Adds a task, then checks it' })).toEqual({ ok: true, file: 'add-task.yaml', created: false })
    // Refused with Tapflow's reason; nothing written.
    expect(await flows.save(root, { name: 'Broken', yaml: 'steps:\n  - fly: 1\n' })).toEqual({ ok: false, error: 'Tapflow would not run this flow: steps[0]: unknown step "fly"' })
    expect(fs.existsSync(path.join(root, '.tapflow/flows/broken.yaml'))).toBe(false)
    const listed = flows.list(root, new Map([['add-task.yaml', { status: 'passed' as const, detail: null, runId: 'r', at: 't' }]]))
    expect(listed).toEqual([expect.objectContaining({ file: 'add-task.yaml', name: 'Add task', description: 'Adds a task, then checks it', lastResult: expect.objectContaining({ status: 'passed' }) })])
    expect(flows.read(root, 'add-task.yaml')?.yaml).toContain('tapOn: "Add task"')
    expect(flows.read(root, '../../etc/passwd')).toBeNull()
    expect(flows.delete(root, 'add-task.yaml')).toBe(true)
    expect(flows.delete(root, 'add-task.yaml')).toBe(false)
  })

  it('checks YAML and steps itself when Tapflow is not installed', async () => {
    const flows = createFlows({ loadParser: async () => null })
    expect(await flows.save(temp(), { name: 'x', yaml: 'appId: a\n' })).toEqual({ ok: false, error: 'A flow needs steps.' })
  })
})

describe('flows of a mission and their runs', () => {
  const ctxFor = (repo: string, intent: string | null) => ({
    db: initDb(':memory:'),
    desktopDb: initDesktopDb(':memory:'),
    project: { id: 'p1', name: 'Shop', path: repo },
    flow: { getByConversation: (id: string) => (id === 'mission-1' && intent ? { state: 'active', step: null, worktreePath: intent } : null) },
    broadcast: vi.fn(),
  })

  it('[spec:mobile-flows/where] uses the mission\'s Intent worktree, else the repository', () => {
    const repo = temp()
    const intent = temp()
    const c = ctxFor(repo, intent)
    expect(flowsRoot(c as never, 'mission-1')).toEqual({ root: intent, kind: 'intent' })
    expect(flowsRoot(c as never, 'other')).toEqual({ root: repo, kind: 'repository' })
    expect(flowsRoot(c as never)).toEqual({ root: repo, kind: 'repository' })
  })

  it('[spec:mobile-flows/outside-intent-setting] writes flows outside an Intent only when Settings allows it', async () => {
    const repo = temp()
    const intent = temp()
    const service = createFlowsService({ loadParser: tapflowParser, runTarget: async () => null })
    const c = ctxFor(repo, intent)
    // Inside the mission's active Intent: always, in its worktree.
    expect(await service.save(c as never, { name: 'Add task', yaml: FLOW }, 'mission-1')).toMatchObject({ ok: true, file: 'add-task.yaml' })
    expect(fs.existsSync(path.join(intent, '.tapflow/flows/add-task.yaml'))).toBe(true)
    // Outside it (the checkout): refused by default, nothing written; listed as not writable.
    expect(await service.save(c as never, { name: 'Add task', yaml: FLOW }, 'other')).toMatchObject({ ok: false, code: 'outside_intent', error: expect.stringContaining('Settings') })
    expect(fs.existsSync(path.join(repo, '.tapflow'))).toBe(false)
    expect(service.list(c as never, 'other').writable).toBe(false)
    expect(service.list(c as never, 'mission-1').writable).toBe(true)
    // Allowed in Settings: written to the checkout, and deletable.
    setDesktopSetting(c.desktopDb, MOBILE_FLOWS_OUTSIDE_INTENT_KEY, 'true')
    expect(await service.save(c as never, { name: 'Add task', yaml: FLOW })).toMatchObject({ ok: true })
    expect(service.delete(c as never, 'add-task.yaml')).toEqual({ ok: true })
    setDesktopSetting(c.desktopDb, MOBILE_FLOWS_OUTSIDE_INTENT_KEY, 'false')
    expect(service.delete(c as never, 'add-task.yaml', 'mission-1')).toEqual({ ok: true })
    expect(service.delete(c as never, 'gone.yaml')).toMatchObject({ ok: false, code: 'outside_intent' })
  })

  it('[spec:mobile-flows/run-on-demand] holds the device and asks for its window to close during the run, then frees it', async () => {
    const repo = temp()
    const c = ctxFor(repo, null)
    setDesktopSetting(c.desktopDb, MOBILE_FLOWS_OUTSIDE_INTENT_KEY, 'true')
    const runs = createMobileRunsStore(c.db)
    runs.create({ runId: 'm1', projectId: 'p1', platforms: ['ios'], targetPath: repo, targetKind: 'checkout', deliveryId: null, conversationId: 'mission-1' })
    runs.finish('m1', 'launched', { devices: [{ platform: 'ios', name: 'iPhone 17 Pro', id: 'D656', buildId: 8, sessionId: 's' }] })
    const held: string[] = []
    let child!: EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number }
    const service = createFlowsService({
      loadParser: tapflowParser, runTarget: async () => ({ nodePath: '/n/node', tapflowCli: '/t/tapflow.js', port: 4310, token: 't' }),
      holdDevice: (id) => { held.push(id); return { release: () => { held.push(`-${id}`) } } },
      spawnImpl: (() => { child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 77 }); return child }) as never,
    })
    await service.save(c as never, { name: 'Add task', yaml: FLOW })
    expect(await service.run(c as never, { conversationId: 'mission-1' })).toMatchObject({ ok: true, device: 'iPhone 17 Pro' })
    expect(held).toEqual(['D656'])
    const busy = c.broadcast.mock.calls.map(([m]) => m as { type: string; holdId?: string }).find((m) => m.type === 'mobile_test.device_busy')
    expect(busy).toMatchObject({ projectId: 'p1', deviceId: 'D656', holdId: expect.any(String) })
    child.emit('close', 1)
    await vi.waitFor(() => expect(held).toEqual(['D656', '-D656']))
    expect(c.broadcast).toHaveBeenCalledWith({ type: 'mobile_test.device_free', projectId: 'p1', deviceId: 'D656', holdId: busy!.holdId })
  })

  it('[spec:mobile-flows/run-on-demand] waits for a device its window still holds, then runs', async () => {
    const repo = temp()
    const children: Array<EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number }> = []
    const spawnImpl = vi.fn(() => { const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 900 + children.length }); children.push(child); return child })
    const results: unknown[] = []
    const run = runFlows({
      target: { nodePath: '/n/node', tapflowCli: '/t/tapflow.js', port: 4310, token: 't' }, root: repo, files: ['a.yaml'], buildId: 1, device: 'iPhone 17 Pro',
      projectId: 'p1', chatId: 'mission-busy', hooks: {}, onResults: (r) => results.push(r), spawnImpl: spawnImpl as never, retryDelayMs: 1,
    })
    children[0]!.stderr.emit('data', Buffer.from('✗ device "iPhone 17 Pro" is busy (another session is active)\n'))
    // Tapflow leaves an empty report when it ran nothing (seen live).
    const first = spawnImpl.mock.calls[0]![1] as string[]
    fs.writeFileSync(first[first.indexOf('--junit') + 1]!, '<testsuites></testsuites>')
    children[0]!.emit('close', 2)
    await vi.waitFor(() => expect(children).toHaveLength(2))
    const args = spawnImpl.mock.calls[1]![1] as string[]
    fs.writeFileSync(args[args.indexOf('--junit') + 1]!, '<testsuite><testcase name="A" classname="x"></testcase></testsuite>')
    children[1]!.emit('close', 0)
    await run.done
    expect(results).toEqual([[{ name: 'A', status: 'passed', detail: null }]])
    const [entry] = listBackgroundProcesses({ projectId: 'p1', chatId: 'mission-busy', includeFinished: true })
    expect(getBackgroundProcessLogs(0, { processId: entry!.processId })?.lines.map((line) => line.line)).toContain('The device is still open in its window; waiting for it to be free…')
  })

  it('[spec:mobile-flows/run-on-demand] runs flows on the last launched build and records each result, in the mission\'s Processes', async () => {
    const repo = temp()
    const c = ctxFor(repo, null)
    const service = createFlowsService({ loadParser: tapflowParser, runTarget: async () => ({ nodePath: '/n/node', tapflowCli: '/t/tapflow.js', port: 4310, token: 'tflw_pat_x' }) })
    expect(await service.run(c as never, { conversationId: 'mission-1' })).toMatchObject({ ok: false, code: 'no_build' })
    const runs = createMobileRunsStore(c.db)
    runs.create({ runId: 'm1', projectId: 'p1', platforms: ['android'], targetPath: repo, targetKind: 'checkout', deliveryId: null, conversationId: 'mission-1' })
    runs.finish('m1', 'launched', { devices: [{ platform: 'android', name: 'tapflow-phone', id: 'avd:tapflow-phone', buildId: 8, sessionId: 's' }] })
    expect(await service.run(c as never, { conversationId: 'mission-1' })).toMatchObject({ ok: false, code: 'no_flows' })
    setDesktopSetting(c.desktopDb, MOBILE_FLOWS_OUTSIDE_INTENT_KEY, 'true')
    await service.save(c as never, { name: 'Add task', yaml: FLOW })
    expect(c.broadcast).toHaveBeenCalledWith({ type: 'mobile_flows.changed', projectId: 'p1' })

    // The runner, as tapflow flow run: a JUnit report where --junit says.
    const spawned: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = []
    let child: EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number }
    const spawnImpl = vi.fn((_cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv }) => {
      spawned.push({ args, env: opts.env })
      child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 4321 })
      return child
    })
    const results: Array<[unknown, string]> = []
    const run = runFlows({
      target: { nodePath: '/n/node', tapflowCli: '/t/tapflow.js', port: 4310, token: 'tflw_pat_x' }, root: repo, files: ['add-task.yaml'], buildId: 8, device: 'tapflow-phone',
      projectId: 'p1', chatId: 'mission-9', hooks: {}, onResults: (r, id) => results.push([r, id]), spawnImpl: spawnImpl as never,
    })
    const args = spawned[0]!.args
    expect(args.slice(0, 4)).toEqual(['/t/tapflow.js', 'flow', 'run', '.tapflow/flows/add-task.yaml'])
    expect(args).toEqual(expect.arrayContaining(['--build', '8', '--device', 'tapflow-phone', '--relay', 'ws://127.0.0.1:4310']))
    // The token never goes on the command line.
    expect(args.join(' ')).not.toContain('tflw_pat_x')
    expect(spawned[0]!.env.TAPFLOW_TOKEN).toBe('tflw_pat_x')
    child!.stdout.emit('data', Buffer.from('▶ Add task\n✓ passed\n'))
    fs.writeFileSync(args[args.indexOf('--junit') + 1]!, '<testsuite><testcase name="Add task" classname="x"></testcase></testsuite>')
    child!.emit('close', 0)
    await run.done
    expect(results[0]![0]).toEqual([{ name: 'Add task', status: 'passed', detail: null }])
    const [entry] = listBackgroundProcesses({ projectId: 'p1', chatId: 'mission-9', includeFinished: true })
    expect(entry).toMatchObject({ observed: true, status: 'exited', command: 'Tapflow flows · 1 on tapflow-phone' })
    expect(getBackgroundProcessLogs(0, { processId: entry!.processId })?.lines.map((line) => line.line)).toEqual(['▶ Add task', '✓ passed', '1 of 1 flows passed.'])

    // Results are kept per project and file, and cleared when the flow changes.
    const store = createFlowsStore(c.db)
    store.record('p1', 'add-task.yaml', { status: 'failed', detail: 'Not visible', runId: 'r', at: 't' })
    expect(service.list(c as never).flows[0]!.lastResult).toMatchObject({ status: 'failed' })
    await service.save(c as never, { name: 'Add task', yaml: FLOW })
    expect(service.list(c as never).flows[0]!.lastResult).toBeNull()
  })
})
