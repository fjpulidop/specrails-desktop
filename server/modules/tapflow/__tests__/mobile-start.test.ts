import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initDb } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import type { ProjectContext } from '../../../project-registry'
import { mobileTestOptions, mobileTestRunView, startMobileTest, type MobileOfferEnv, restartMobileTest, setUpRunSigning } from '../adapters/mobile-offer'
import { createMobileRunsStore } from '../adapters/mobile-runs-store'
import { finishMobileRun, mobileRunPid } from '../adapters/mobile-run-process'
import { listBackgroundProcesses } from '../../../transient-children'
import { latestRunOnDevice, missionTapflowRoots } from '../runtime'

const upserts = vi.hoisted(() => [] as Array<{ conversationId: string; row: Record<string, unknown>; key: string }>)
vi.mock('../../missions/runtime/agent-chat-registry', () => ({
  getAgentChatManager: () => ({ upsertSystemRow: (conversationId: string, row: Record<string, unknown>, key: string) => { upserts.push({ conversationId, row, key }); return 'row-1' } }),
}))

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const temp = (prefix: string) => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); dirs.push(dir); return dir }
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()
const write = (root: string, file: string, content: string) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), content) }

const ANDROID_APP = { 'androidApp/settings.gradle.kts': '', 'androidApp/app/build.gradle.kts': 'plugins { id("com.android.application") }' }
const IOS_APP = { 'Shop.xcodeproj/project.pbxproj': 'productType = "com.apple.product-type.application";\nSDKROOT = iphoneos;\n' }

/** A repository whose checkout has an iOS app and whose `android` branch also has an Android one. */
function project() {
  const repo = temp('mobile-start-repo-')
  git(repo, 'init', '-q', '-b', 'main')
  for (const [file, content] of Object.entries(IOS_APP)) write(repo, file, content)
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'ios')
  git(repo, 'checkout', '-qb', 'android')
  for (const [file, content] of Object.entries(ANDROID_APP)) write(repo, file, content)
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'android')
  git(repo, 'checkout', '-q', 'main')
  const data = temp('mobile-start-data-')
  // The mission's Intent worktree: a copy with the Android app.
  const intent = temp('mobile-start-intent-')
  for (const [file, content] of Object.entries({ ...IOS_APP, ...ANDROID_APP })) write(intent, file, content)
  const runs: Array<Record<string, unknown>> = []
  let finish: () => void = () => {}
  const finished = new Promise<void>((resolve) => { finish = resolve })
  const c = {
    db: initDb(':memory:'),
    desktopDb: initDesktopDb(':memory:'),
    project: { id: 'p1', name: 'Shop', path: repo, db_path: path.join(data, 'jobs.sqlite'), provider: 'claude' },
    loopRunManager: { run: vi.fn(async (input: Record<string, unknown>) => { runs.push(input); await finished; return { runId: input.runId, outcome: 'success' } }) },
    onLoopRunFinished: vi.fn(),
    broadcast: vi.fn(),
    flow: { getByConversation: (id: string) => (id === 'mission-1' ? { id: 'flow-1', state: 'active', step: null, worktreePath: intent } : null) },
  } as unknown as ProjectContext
  c.desktopDb.prepare("INSERT INTO agent_conversations (id, pinned_project_id) VALUES ('mission-1', 'p1'), ('mission-elsewhere', 'p2')").run()
  return { c, repo, data, intent, runs, finish: () => { finish() } }
}

const env = (over: Partial<MobileOfferEnv> = {}): MobileOfferEnv => ({
  tapflowReady: async () => true,
  capabilities: async () => ({ engineV2: 1, workflowDefinitions: 1, hostTasks: 1 }),
  devices: async () => [{ id: 'avd:tapflow-phone', name: 'tapflow-phone', platform: 'android', booted: false }],
  ...over,
})

describe('starting Test in Mobile Device by hand', () => {
  it('[spec:mobile-device-testing/run-from-loops] runs the checkout as it is, with the chosen device', async () => {
    const { c, repo, runs, finish } = project()
    const started = await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'], devices: { ios: 'D656F70B-FFE8', android: 'ignored' } }, env())
    expect(started).toMatchObject({ ok: true })
    const runId = (started as { runId: string }).runId
    expect(runs[0]).toMatchObject({ loopId: 'factory:mobile-test', cwd: repo, repoDir: repo, runId })
    expect(createMobileRunsStore(c.db).get(runId)).toMatchObject({ targetKind: 'checkout', targetPath: repo, deliveryId: null, devices: { ios: 'D656F70B-FFE8' } })
    expect(mobileTestRunView(c, runId)).toMatchObject({ state: 'running', platforms: ['ios'], targetKind: 'checkout', devices: [] })
    finish()
  })

  it('starts on the Settings default effort only as a preference: a default never refuses the test', async () => {
    const { applyAgentDefaultsPatch } = await import('../../agents/runtime/agent-defaults')
    const { c, runs, finish } = project()
    applyAgentDefaultsPatch(c.desktopDb, { providers: { claude: { custom: true, pipelineModel: 'sonnet', pipelineEffort: 'high' } } })
    expect(await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'], devices: { ios: 'D656F70B-FFE8' } }, env())).toMatchObject({ ok: true })
    // Without the declaration Core would take the level as a must-confirm effort of the test's steps.
    expect(runs[0]).toMatchObject({ provider: 'claude', model: 'sonnet', effort: 'high', effortSource: 'settings-default' })
    finish()
  })

  it('declares no effort source when Settings names no effort', async () => {
    const { c, runs, finish } = project()
    expect(await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'], devices: { ios: 'D656F70B-FFE8' } }, env())).toMatchObject({ ok: true })
    expect(runs[0]).not.toHaveProperty('effort')
    expect(runs[0]).not.toHaveProperty('effortSource')
    finish()
  })

  it('[spec:mobile-device-testing/build-outside-repo] removes earlier build output from the checkout before the loop checks it, and fails a run the loop ended early', async () => {
    const { c, repo } = project()
    write(repo, '.specrails/mobile-build/ios/SourcePackages/checkouts/Pkg/.git/HEAD', 'ref')
    // Core refuses the run before the build starts (no handler settles it).
    ;(c.loopRunManager.run as ReturnType<typeof vi.fn>).mockImplementationOnce(async (input: Record<string, unknown>) => {
      c.db.prepare("INSERT INTO loop_runs (id, project_id, loop_id, loop_name, status, final_outcome, failure_diagnosis, started_at, created_at) VALUES (?, 'p1', 'factory:mobile-test', 'Test in Mobile Device', 'completed', 'failed', ?, 't', 1)")
        .run(input.runId, JSON.stringify({ detail: 'Candidate contains a directory entry or unsupported file: x' }))
      return { runId: input.runId, outcome: 'failed' }
    })
    const started = await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'] }, env())
    expect(fs.existsSync(path.join(repo, '.specrails/mobile-build'))).toBe(false)
    const runId = (started as { runId: string }).runId
    await vi.waitFor(() => expect(createMobileRunsStore(c.db).get(runId)).toMatchObject({ state: 'failed', result: { detail: 'Candidate contains a directory entry or unsupported file: x' } }))
  })

  it('[spec:mobile-device-testing/run-from-loops] waits for the previous test of the working copy to let go of it, and says so when it never does', async () => {
    const { c, runs } = project()
    const run = c.loopRunManager.run as ReturnType<typeof vi.fn>
    run.mockImplementationOnce(async () => { throw new Error('runtime_run_active: repository mounted (r-prev)') })
    const started = await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'] }, { ...env(), claimRetryMs: 1, claimWaitMs: 5_000 })
    await vi.waitFor(() => expect(runs).toHaveLength(1))
    expect(run).toHaveBeenCalledTimes(2)
    // Held for good: the run fails with a reason a person understands.
    run.mockImplementation(async () => { throw new Error('runtime_run_active: repository mounted (r-rail)') })
    const blocked = await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'] }, { ...env(), claimRetryMs: 1, claimWaitMs: 20 })
    const blockedId = (blocked as { runId: string }).runId
    await vi.waitFor(() => expect(createMobileRunsStore(c.db).get(blockedId)).toMatchObject({ state: 'failed', result: { detail: expect.stringContaining('Another run is still using this working copy') } }))
    expect((started as { ok: boolean }).ok).toBe(true)
  })

  it('fails a run left running after its loop ended (an earlier build, a restart), with the loop\'s reason', () => {
    const { c } = project()
    const store = createMobileRunsStore(c.db)
    store.create({ runId: 'old', projectId: 'p1', platforms: ['ios'], targetPath: '/x', targetKind: 'checkout', deliveryId: null, conversationId: null })
    store.create({ runId: 'live', projectId: 'p1', platforms: ['ios'], targetPath: '/x', targetKind: 'checkout', deliveryId: null, conversationId: null })
    c.db.prepare("INSERT INTO loop_runs (id, project_id, loop_id, loop_name, status, final_outcome, failure_diagnosis, started_at, created_at) VALUES ('old', 'p1', 'factory:mobile-test', 'T', 'completed', 'failed', ?, 't', 1), ('live', 'p1', 'factory:mobile-test', 'T', 'running', NULL, NULL, 't', 2)")
      .run(JSON.stringify({ detail: 'Candidate contains a directory entry' }))
    expect(store.get('old')).toMatchObject({ state: 'failed', result: { detail: 'Candidate contains a directory entry' } })
    expect(store.get('live')).toMatchObject({ state: 'running' })
  })

  it('[spec:mobile-device-testing/run-from-loops] builds a branch in a temporary worktree and removes it when the run ends', async () => {
    const { c, repo, data, runs, finish } = project()
    const started = await startMobileTest(c, { target: { kind: 'branch', branch: 'android' }, platforms: ['android'] }, env())
    expect(started).toMatchObject({ ok: true })
    const scratch = runs[0]!.cwd as string
    expect(scratch.startsWith(path.join(data, 'mobile-test'))).toBe(true)
    expect(fs.existsSync(path.join(scratch, 'androidApp/app/build.gradle.kts'))).toBe(true)
    // The checkout itself never moved.
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    finish()
    await vi.waitFor(() => expect(fs.existsSync(scratch)).toBe(false))
    expect(git(repo, 'worktree', 'list')).not.toContain(scratch)
  })

  it('refuses what it cannot build: an unknown branch, a platform the code lacks, Tapflow missing, an old Core', async () => {
    const { c, runs, data } = project()
    expect(await startMobileTest(c, { target: { kind: 'branch', branch: 'nope' }, platforms: ['ios'] }, env())).toMatchObject({ ok: false, status: 404, code: 'branch_not_found' })
    expect(await startMobileTest(c, { target: { kind: 'branch', branch: '--upload-pack=x' }, platforms: ['ios'] }, env())).toMatchObject({ ok: false, code: 'branch_not_found' })
    expect(await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['android'] }, env())).toMatchObject({ ok: false, status: 409, code: 'no_app' })
    // A branch without the app leaves no worktree behind.
    expect(await startMobileTest(c, { target: { kind: 'branch', branch: 'main' }, platforms: ['android'] }, env())).toMatchObject({ ok: false, code: 'no_app' })
    expect(fs.readdirSync(path.join(data, 'mobile-test'))).toEqual([])
    expect(await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'] }, env({ tapflowReady: async () => false }))).toMatchObject({ ok: false, code: 'tapflow_not_installed' })
    expect(await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'] }, env({ capabilities: async () => ({ engineV2: 1 }) }))).toMatchObject({ ok: false, code: 'engine_unsupported' })
    expect(await startMobileTest(c, { target: { kind: 'delivery', deliveryId: 'ghost' }, platforms: ['ios'] }, env())).toMatchObject({ ok: false, status: 404 })
    expect(runs).toEqual([])
  })

  it('[spec:mobile-device-testing/agent-runs-the-app] runs the mission\'s own Intent worktree and shows the run in its Processes', async () => {
    const { c, intent, runs, finish } = project()
    const started = await startMobileTest(c, { target: { kind: 'mission' }, platforms: ['android'], conversationId: 'mission-1' }, env())
    expect(started).toMatchObject({ ok: true })
    const runId = (started as { runId: string }).runId
    expect(runs[0]).toMatchObject({ cwd: intent, repoDir: intent })
    expect(createMobileRunsStore(c.db).get(runId)).toMatchObject({ targetKind: 'intent', targetPath: intent, conversationId: 'mission-1' })
    const [entry] = listBackgroundProcesses({ projectId: 'p1', chatId: 'mission-1' })
    expect(entry).toMatchObject({ observed: true, status: 'running', flowId: 'flow-1', command: 'Test in Mobile Device · Android · Intent session' })
    expect(c.broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'background_process.started', projectId: 'p1' }))
    // The mission shows the run as a card that opens the device once it runs.
    expect(upserts.at(-1)).toMatchObject({ conversationId: 'mission-1', key: `mobile-test-run:${runId}`, row: { kind: 'mobile-test-offer', deliveryId: '', state: 'started', runId, autoOpen: true, platforms: ['android'] } })
    finish()
    await vi.waitFor(() => expect(listBackgroundProcesses({ projectId: 'p1', chatId: 'mission-1', includeFinished: true })[0]).toMatchObject({ status: 'failed' }))
  })

  it('[spec:android-signing-diagnosis/temporary-signing-key] runs a failed run again with its target, with the temporary key only when the person asked', async () => {
    const { c, repo, intent, runs, finish } = project()
    const first = await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'], devices: { ios: 'D1' } }, env())
    const firstId = (first as { runId: string }).runId
    expect(createMobileRunsStore(c.db).get(firstId)!.options).toEqual({})
    // Still going: nothing starts.
    expect(await restartMobileTest(c, firstId, {}, env())).toMatchObject({ ok: false, status: 409, code: 'run_active' })
    createMobileRunsStore(c.db).finish(firstId, 'failed', { detail: 'keystore', signing: { config: 'debug', file: 'keystore.properties', exists: false, keys: [{ role: 'storeFile', name: 'signing.store.file' }], readsEnv: false, doc: null, keystoreMissing: false, temporary: true, secret: 'never' } })
    // The run's view carries what the project reads, names only.
    expect(mobileTestRunView(c, firstId)!.signing).toEqual({ config: 'debug', file: 'keystore.properties', exists: false, keys: [{ role: 'storeFile', name: 'signing.store.file' }], readsEnv: false, doc: null, keystoreMissing: false, temporary: true })
    const again = await restartMobileTest(c, firstId, { temporarySigning: true }, env())
    const againId = (again as { runId: string }).runId
    expect(again).toMatchObject({ ok: true })
    expect(createMobileRunsStore(c.db).get(againId)).toMatchObject({ targetKind: 'checkout', targetPath: repo, devices: { ios: 'D1' }, options: { temporarySigning: true } })
    expect(runs).toHaveLength(2)
    // A mission's run goes on in its Intent session; a branch run's folder is gone.
    const mission = await startMobileTest(c, { target: { kind: 'mission' }, platforms: ['android'], conversationId: 'mission-1' }, env())
    createMobileRunsStore(c.db).finish((mission as { runId: string }).runId, 'failed', { detail: 'x' })
    const missionAgain = await restartMobileTest(c, (mission as { runId: string }).runId, {}, env())
    expect(createMobileRunsStore(c.db).get((missionAgain as { runId: string }).runId)).toMatchObject({ targetKind: 'intent', targetPath: intent, conversationId: 'mission-1', options: {} })
    createMobileRunsStore(c.db).create({ runId: 'branch-run', projectId: 'p1', platforms: ['ios'], targetPath: '/gone', targetKind: 'branch', deliveryId: null, conversationId: null })
    createMobileRunsStore(c.db).finish('branch-run', 'failed', { detail: 'x' })
    expect(await restartMobileTest(c, 'branch-run', {}, env())).toMatchObject({ ok: false, status: 409, code: 'not_restartable' })
    expect(await restartMobileTest(c, 'nope', {}, env())).toMatchObject({ ok: false, status: 404 })
    finish()
  })

  it('[spec:mobile-device-testing/installed-app-in-the-way] runs again removing only the app the failed run named, and keeps its temporary key', async () => {
    const { c } = project()
    const first = await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'], temporarySigning: true, uninstall: ['com.kept.app', 'not a package'] }, env())
    const firstId = (first as { runId: string }).runId
    expect(createMobileRunsStore(c.db).get(firstId)!.options).toEqual({ temporarySigning: true, uninstall: ['com.kept.app'] })
    createMobileRunsStore(c.db).finish(firstId, 'failed', { detail: 'Android: in the way', installConflict: { kind: 'duplicate-permission', package: 'com.example.shop.beta', device: 'Pixel 9', permission: 'P', installing: 'com.example.shop' } })
    expect(mobileTestRunView(c, firstId)!.installConflict).toEqual({ kind: 'duplicate-permission', package: 'com.example.shop.beta', device: 'Pixel 9', permission: 'P' })
    expect(await restartMobileTest(c, firstId, { uninstall: 'com.other.app' }, env())).toMatchObject({ ok: false, status: 409, code: 'no_install_conflict' })
    const again = await restartMobileTest(c, firstId, { uninstall: 'com.example.shop.beta' }, env())
    expect(createMobileRunsStore(c.db).get((again as { runId: string }).runId)!.options).toEqual({ temporarySigning: true, uninstall: ['com.kept.app', 'com.example.shop.beta'] })
    // A launch stopped by a locked device: the run names it (to open its window), and a plain "run again" keeps the options.
    const againId = (again as { runId: string }).runId
    createMobileRunsStore(c.db).finish(againId, 'failed', { detail: 'Android: locked', lockedDevice: { id: 'avd:Pixel_9', name: 'Pixel 9', platform: 'android', sessionId: 'S1', buildId: 7, extra: 1 } })
    expect(mobileTestRunView(c, againId)!.lockedDevice).toEqual({ id: 'avd:Pixel_9', name: 'Pixel 9', platform: 'android', sessionId: 'S1', buildId: 7 })
    const third = await restartMobileTest(c, againId, {}, env())
    expect(createMobileRunsStore(c.db).get((third as { runId: string }).runId)!.options).toEqual({ temporarySigning: true, uninstall: ['com.kept.app', 'com.example.shop.beta'] })
  })

  it('[spec:android-signing-diagnosis/signing-in-other-working-copies] carries the checkout\'s signing file to another working copy, and sets signing up where the run built', async () => {
    const { c, repo, intent, finish } = project()
    const carry = vi.fn(async () => 'keystore.properties')
    const setup = vi.fn(async () => ({ ok: true as const, files: ['/x'] }))
    const signing = { carry, setup } as unknown as NonNullable<MobileOfferEnv['signing']>
    await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['android'] }, env({ signing }))
    expect(carry).not.toHaveBeenCalled()
    const started = await startMobileTest(c, { target: { kind: 'mission' }, platforms: ['android'], conversationId: 'mission-1' }, env({ signing }))
    expect(carry).toHaveBeenCalledWith(repo, intent)
    const runId = (started as { runId: string }).runId
    const values = { keystorePath: '/k', storePassword: 'p', keyAlias: 'a', keyPassword: '' }
    expect(await setUpRunSigning(c, runId, values, env({ signing }))).toEqual({ ok: true, files: ['/x'] })
    expect(setup).toHaveBeenCalledWith(intent, repo, values, 'debug')
    expect(await setUpRunSigning(c, 'nope', values, env({ signing }))).toMatchObject({ ok: false, status: 404 })
    expect(await setUpRunSigning(c, runId, values, env())).toMatchObject({ ok: false, code: 'unavailable' })
    finish()
  })

  it('refuses the mission target without an active Intent, and a mission of another project', async () => {
    const { c, runs } = project()
    c.desktopDb.prepare("INSERT INTO agent_conversations (id, pinned_project_id) VALUES ('mission-2', 'p1')").run()
    expect(await startMobileTest(c, { target: { kind: 'mission' }, platforms: ['ios'], conversationId: 'mission-2' }, env())).toMatchObject({ ok: false, status: 409, code: 'no_intent_session' })
    expect(await startMobileTest(c, { target: { kind: 'mission' }, platforms: ['ios'] }, env())).toMatchObject({ ok: false, code: 'no_intent_session' })
    expect(await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'], conversationId: 'mission-elsewhere' }, env())).toMatchObject({ ok: false, status: 404, code: 'mission_not_found' })
    expect(runs).toEqual([])
  })

  it('[spec:mobile-device-testing/mission-resources] gives the mission its device, its build in progress and the Tapflow service', async () => {
    const { c, finish } = project()
    const started = await startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'], conversationId: 'mission-1' }, env())
    const runId = (started as { runId: string }).runId
    const UDID = 'D656F70B-FFE8-46C9-83BE-D1FBC13B8779'
    const table = [
      { pid: 100, ppid: 1, command: '/n/node /t/node_modules/tapflow/bin/tapflow.js start' },
      { pid: 200, ppid: 1, command: `launchd_sim /Users/me/Library/Developer/CoreSimulator/Devices/${UDID}/data/var/run/launchd_bootstrap.plist` },
      { pid: 210, ppid: 1, command: 'launchd_sim /Users/me/Library/Developer/CoreSimulator/Devices/AAAAAAAA-0000-0000-0000-000000000000/data/x' },
      { pid: 300, ppid: 1, command: 'xcodebuild build -scheme Shop' },
    ]
    mobileRunPid(runId, 300)
    expect(missionTapflowRoots(c.db, 'mission-1', table).map((root) => [root.kind, root.pid])).toEqual([['mobile-build', 300], ['tapflow-service', 100]])
    // Launched on the iPhone: that simulator (not another one booted) is the mission's.
    createMobileRunsStore(c.db).finish(runId, 'launched', { summary: 'iOS on iPhone 17 Pro', devices: [{ platform: 'ios', id: UDID, name: 'iPhone 17 Pro' }] })
    finishMobileRun(runId, 'exited')
    expect(missionTapflowRoots(c.db, 'mission-1', table).map((root) => [root.kind, root.pid])).toEqual([['mobile-device', 200], ['tapflow-service', 100]])
    // Open shows the app this run launched there.
    expect(missionTapflowRoots(c.db, 'mission-1', table)[0]).toMatchObject({ deviceId: UDID, openRunId: runId })
    expect(missionTapflowRoots(c.db, 'other-mission', table)).toEqual([])
    finish()
  })

  it('[spec:mobile-device-testing/open-any-device] finds the latest run that launched an app on a device, across projects', () => {
    const UDID = 'D656F70B-FFE8-46C9-83BE-D1FBC13B8779'
    const a = initDb(':memory:'), b = initDb(':memory:')
    const launch = (db: typeof a, runId: string, devices: unknown[], at: string) => {
      const store = createMobileRunsStore(db)
      store.create({ runId, projectId: 'x', platforms: ['ios'], targetPath: '/x', targetKind: 'checkout', deliveryId: null, conversationId: null })
      store.finish(runId, 'launched', { devices })
      db.prepare('UPDATE mobile_test_runs SET updated_at = ? WHERE run_id = ?').run(at, runId)
    }
    launch(a, 'old', [{ platform: 'ios', id: UDID }], '2026-11-28T10:00:00Z')
    launch(b, 'new', [{ platform: 'ios', id: UDID.toLowerCase() }], '2026-11-28T12:00:00Z')
    launch(b, 'android', [{ platform: 'android', id: 'avd:tapflow-phone' }], '2026-11-28T13:00:00Z')
    const projects = [{ projectId: 'pa', db: a }, { projectId: 'pb', db: b }]
    expect(latestRunOnDevice(projects, UDID)).toEqual({ projectId: 'pb', runId: 'new', platform: 'ios' })
    expect(latestRunOnDevice(projects, 'avd:tapflow-phone')).toEqual({ projectId: 'pb', runId: 'android', platform: 'android' })
    // A device no mobile test of Specrails used: nothing to open.
    expect(latestRunOnDevice(projects, 'AAAAAAAA-0000-0000-0000-000000000000')).toBeNull()
  })

  it('[spec:mobile-device-testing/core-could-not-be-loaded] tells a Core that did not load from a Core that is too old', async () => {
    const { c, runs } = project()
    const log = vi.fn()
    const broken = (over: Partial<MobileOfferEnv> = {}) => env({ capabilities: async () => { throw new Error('Programmatic agent runtime is unavailable.\n  at load') }, coreStatusError: () => null, log, ...over })
    const start = (over: MobileOfferEnv) => startMobileTest(c, { target: { kind: 'checkout' }, platforms: ['ios'] }, over)

    const thrown = await start(broken())
    expect(thrown).toMatchObject({ ok: false, status: 409, code: 'core_unavailable' })
    expect(thrown.ok ? '' : thrown.error).toBe('Specrails Core could not be loaded: Programmatic agent runtime is unavailable. at load. Updating Core does not fix this; restart Specrails, and reinstall it if this repeats.')
    // Why no package was selected says more than the loader's error.
    const selected = await start(broken({ coreStatusError: () => 'Core framework 6.12.3 is installed, but its runtime package is unavailable.' }))
    expect(selected.ok ? '' : selected.error).toContain('could not be loaded: Core framework 6.12.3 is installed, but its runtime package is unavailable. Updating Core does not fix this')
    // A long child process error stays one readable line.
    const long = await start(broken({ capabilities: async () => { throw new Error('x'.repeat(900)) } }))
    expect(long.ok ? '' : long.error).toMatch(/could not be loaded: x{299}… Updating/)
    // A Core that loads without host tasks still asks for the update.
    const old = await start(env({ capabilities: async () => ({ engineV2: 1, workflowDefinitions: 1 }), log }))
    expect(old).toMatchObject({ ok: false, code: 'engine_unsupported', error: 'This Specrails Core cannot run host tasks; update Core.' })
    expect(runs).toEqual([])

    expect(await mobileTestOptions(c, broken())).toMatchObject({ ready: true, hostTasks: false, coreError: 'Programmatic agent runtime is unavailable. at load' })
    expect(await mobileTestOptions(c, env({ capabilities: async () => ({ engineV2: 1 }) }))).toMatchObject({ hostTasks: false, coreError: null })
    expect(await mobileTestOptions(c, env())).toMatchObject({ hostTasks: true, coreError: null })
    // The form asks on every open: each reason is logged once.
    expect(log.mock.calls.map(([line]) => line).filter((line) => line === '[tapflow] Core runtime could not be loaded: Programmatic agent runtime is unavailable. at load')).toHaveLength(1)
    expect(log).toHaveBeenCalledTimes(3)
  })

  it('offers the checkout apps, the current branch, local branches and Tapflow devices', async () => {
    const { c } = project()
    const options = await mobileTestOptions(c, env())
    expect(options).toMatchObject({ ready: true, hostTasks: true, checkout: { branch: 'main', platforms: ['ios'], recommended: 'ios' }, deliveries: [] })
    expect(options.branches.sort()).toEqual(['android', 'main'])
    expect(options.devices).toEqual([{ id: 'avd:tapflow-phone', name: 'tapflow-phone', platform: 'android', booted: false }])
    // Tapflow off: no device list, the run lets Tapflow pick.
    expect((await mobileTestOptions(c, env({ tapflowReady: async () => false }))).devices).toBeNull()
  })
})
