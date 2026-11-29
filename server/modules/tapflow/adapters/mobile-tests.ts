/**
 * Runs the app's own tests (OpenSpec change `add-mobile-app-tests`): XCTest on the iOS simulator, Gradle unit and
 * instrumented tests, `flutter test`, Jest. In the mission's working copy (its Intent worktree, else the project),
 * after the dependencies a build would install, one suite after another; each suite's output in the mission's
 * Processes, its report read into a result (`app-tests.ts`) and kept in `mobile_test_suite_runs`.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DbInstance } from '../../../db'
import { registerObservedProcess, type BackgroundProcessHooks } from '../../../transient-children'
import { gradleReportDir, parseFlutterMachine, parseJestJson, parseJUnitReports, parseXcresult, suiteSummary, testSuitesFor, type TestScope, type TestSuitePlan, type TestSuiteResult } from '../app-tests'
import type { MobilePlatform } from '../mobile-project'
import type { createMobileBuilder } from './mobile-build'

export interface MobileTestSuiteRun {
  runId: string
  projectId: string
  conversationId: string | null
  targetPath: string
  platforms: MobilePlatform[]
  scopes: TestScope[]
  state: 'running' | 'passed' | 'failed' | 'error'
  suites: TestSuiteResult[]
  detail: string | null
  createdAt: string
  updatedAt: string
}

interface Row { run_id: string; project_id: string; conversation_id: string | null; target_path: string; platforms: string; scopes: string; state: MobileTestSuiteRun['state']; suites: string; detail: string | null; created_at: string; updated_at: string }
const toRun = (row: Row): MobileTestSuiteRun => ({
  runId: row.run_id, projectId: row.project_id, conversationId: row.conversation_id, targetPath: row.target_path, platforms: JSON.parse(row.platforms), scopes: JSON.parse(row.scopes),
  state: row.state, suites: JSON.parse(row.suites), detail: row.detail, createdAt: row.created_at, updatedAt: row.updated_at,
})

export function createMobileTestSuitesStore(db: DbInstance) {
  const now = () => new Date().toISOString()
  return {
    create(run: Pick<MobileTestSuiteRun, 'runId' | 'projectId' | 'conversationId' | 'targetPath' | 'platforms' | 'scopes'>): void {
      db.prepare(`INSERT INTO mobile_test_suite_runs (run_id, project_id, conversation_id, target_path, platforms, scopes, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?)`)
        .run(run.runId, run.projectId, run.conversationId, run.targetPath, JSON.stringify(run.platforms), JSON.stringify(run.scopes), now(), now())
    },
    update(runId: string, patch: Partial<Pick<MobileTestSuiteRun, 'state' | 'suites' | 'detail'>>): void {
      const current = this.get(runId)
      if (!current) return
      db.prepare('UPDATE mobile_test_suite_runs SET state = ?, suites = ?, detail = ?, updated_at = ? WHERE run_id = ?')
        .run(patch.state ?? current.state, JSON.stringify(patch.suites ?? current.suites), patch.detail === undefined ? current.detail : patch.detail, now(), runId)
    },
    get(runId: string): MobileTestSuiteRun | null {
      const row = db.prepare('SELECT * FROM mobile_test_suite_runs WHERE run_id = ?').get(runId) as Row | undefined
      return row ? toRun(row) : null
    },
    latest(conversationId: string | null, limit = 5): MobileTestSuiteRun[] {
      const rows = conversationId
        ? db.prepare('SELECT * FROM mobile_test_suite_runs WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?').all(conversationId, limit)
        : db.prepare('SELECT * FROM mobile_test_suite_runs ORDER BY created_at DESC LIMIT ?').all(limit)
      return (rows as Row[]).map(toRun)
    },
    /** A run left `running` by a server that stopped never finishes: it is an error with that reason. */
    settleInterrupted(): void {
      db.prepare("UPDATE mobile_test_suite_runs SET state = 'error', detail = COALESCE(detail, 'Specrails stopped while the tests ran.'), updated_at = ? WHERE state = 'running'").run(now())
    },
  }
}
export type MobileTestSuitesStore = ReturnType<typeof createMobileTestSuitesStore>

type Builder = ReturnType<typeof createMobileBuilder>

export interface MobileTestsDeps {
  builder: Pick<Builder, 'prepare' | 'scheme' | 'derivedData' | 'androidEnv' | 'flavor' | 'run' | 'apps'>
  /** A booted simulator's UDID / a running emulator's adb serial for device suites (booting one when needed); null: none. */
  device: { ios: () => Promise<string | null>; android: () => Promise<string | null> }
  /** Keeps the device booted while its suite runs. */
  holdDevice?: (deviceId: string) => { release: () => void }
  /** Reads an `.xcresult` (`xcresulttool get test-results summary|tests`). */
  xcresult?: (bundle: string, what: 'summary' | 'tests') => Promise<string>
  reportRoot?: string
}

const SUITE_TIMEOUT_MS = 45 * 60_000

async function readXcresult(bundle: string, what: 'summary' | 'tests'): Promise<string> {
  const { execFile } = await import('node:child_process')
  return new Promise((resolve, reject) => execFile('xcrun', ['xcresulttool', 'get', 'test-results', what, '--path', bundle], { maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))))
}

/** Every `*.xml` under `dir` (Gradle writes one per test class, connected tests one folder per device). */
function xmlReports(dir: string): string[] {
  const out: string[] = []
  const walk = (current: string) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(current, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.xml')) { try { out.push(fs.readFileSync(full, 'utf8')) } catch { /* unreadable */ } }
    }
  }
  walk(dir)
  return out
}

/** Why an xcodebuild test run reported nothing (the scheme has no test action), from its output. */
function noTestAction(tail: string): boolean {
  return /is not currently configured for the test action|There are no test bundles available to test/i.test(tail)
}

export function createMobileTests(deps: MobileTestsDeps) {
  const reportRoot = deps.reportRoot ?? path.join(os.tmpdir(), 'specrails-mobile-tests')
  const xcresult = deps.xcresult ?? readXcresult

  async function runSuite(plan: TestSuitePlan, targetPath: string, reportDir: string, log: (line: string, source?: 'stdout' | 'stderr') => void, onPid: (pid: number) => void, serial: string | null): Promise<TestSuiteResult> {
    const blank: TestSuiteResult = { kind: plan.kind, platform: plan.platform, label: plan.label, status: 'error', total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0, failures: [], detail: null, command: plan.argv.join(' ') }
    const cwd = path.join(targetPath, plan.cwd)
    // Gradle leaves the previous run's reports where this one writes: start clean.
    if (plan.kind === 'gradle-unit' || plan.kind === 'gradle-device') fs.rmSync(path.join(targetPath, gradleReportDir(plan)), { recursive: true, force: true })
    // Gradle needs the Android SDK and a JDK; connected tests run on the emulator adb names (ANDROID_SERIAL).
    const env = plan.kind === 'gradle-unit' || plan.kind === 'gradle-device'
      ? { ...deps.builder.androidEnv(), ...(plan.kind === 'gradle-device' && serial ? { ANDROID_SERIAL: serial } : {}) } as Record<string, string>
      : undefined
    let machine = ''
    log(`\n▶ ${plan.label}`)
    log(`$ ${plan.argv.join(' ')}`)
    const started = Date.now()
    const outcome = await deps.builder.run(plan.argv, cwd, (line) => {
      if (plan.kind === 'flutter' || plan.kind === 'flutter-device') { machine += `${line}\n`; if (!line.startsWith('{')) log(`  ${line}`) }
      else log(`  ${line}`)
    }, SUITE_TIMEOUT_MS, env, onPid)
    const elapsed = Date.now() - started
    try {
      let result: TestSuiteResult
      if (plan.kind === 'xctest') {
        const bundle = path.join(reportDir, 'ios.xcresult')
        if (!fs.existsSync(bundle)) return noTestAction(outcome.tail) ? { ...blank, status: 'skipped', detail: 'the scheme has no test action' } : { ...blank, detail: `xcodebuild test exited with ${outcome.code ?? 'no code'} before testing (a build error?): ${(outcome.errors ?? [])[0] ?? 'see the output'}` }
        result = parseXcresult(plan, await xcresult(bundle, 'summary'), await xcresult(bundle, 'tests').catch(() => null))
      } else if (plan.kind === 'gradle-unit' || plan.kind === 'gradle-device') {
        const xmls = xmlReports(path.join(targetPath, gradleReportDir(plan)))
        if (!xmls.length) return outcome.code === 0 ? { ...blank, status: 'skipped', detail: 'no test ran' } : { ...blank, detail: `gradle exited with ${outcome.code ?? 'no code'} before testing: ${(outcome.errors ?? [])[0] ?? 'see the output'}` }
        result = parseJUnitReports(plan, xmls)
      } else if (plan.kind === 'jest') {
        const file = path.join(reportDir, 'jest.json')
        if (!fs.existsSync(file)) return { ...blank, detail: `jest exited with ${outcome.code ?? 'no code'} without a report: ${(outcome.errors ?? [])[0] ?? outcome.tail.split('\n').slice(-3).join(' ')}` }
        result = parseJestJson(plan, fs.readFileSync(file, 'utf8'), targetPath)
      } else {
        result = parseFlutterMachine(plan, machine)
        if (!result.total && outcome.code !== 0) return { ...blank, detail: `flutter test exited with ${outcome.code ?? 'no code'}: ${outcome.tail.split('\n').filter(Boolean).slice(-2).join(' ')}` }
      }
      return { ...result, durationMs: result.durationMs || elapsed }
    } catch (error) {
      return { ...blank, detail: `The report could not be read: ${(error as Error).message.split('\n')[0]}` }
    }
  }

  return {
    /**
     * Starts the tests and returns at once; `onChanged` hears every suite that finishes and the end. A run with no
     * runnable suite ends `error` with the reason.
     */
    start(input: { store: MobileTestSuitesStore; projectId: string; conversationId: string | null; targetPath: string; platforms?: MobilePlatform[]; scopes?: TestScope[]; hooks: BackgroundProcessHooks; onChanged?: (run: MobileTestSuiteRun) => void }): { runId: string; done: Promise<MobileTestSuiteRun | null> } {
      const runId = crypto.randomUUID()
      const apps = deps.builder.apps(input.targetPath)
      const platforms = input.platforms?.length ? input.platforms : [...new Set(apps.map((app) => app.platform))]
      const scopes: TestScope[] = input.scopes?.length ? input.scopes : ['unit', 'device']
      input.store.create({ runId, projectId: input.projectId, conversationId: input.conversationId, targetPath: input.targetPath, platforms, scopes })
      const changed = () => { const run = input.store.get(runId); if (run) { try { input.onChanged?.(run) } catch { /* advisory */ } } return run }
      const watch = input.conversationId ? registerObservedProcess({ projectId: input.projectId, chatId: input.conversationId, label: `App tests · ${platforms.map((platform) => (platform === 'ios' ? 'iOS' : 'Android')).join(' + ')}`, cwd: input.targetPath }, input.hooks) : null
      const log = (line: string, source: 'stdout' | 'stderr' = 'stdout') => watch?.appendLine(line, source)
      const done = (async () => {
        const reportDir = path.join(reportRoot, runId)
        fs.mkdirSync(reportDir, { recursive: true })
        try {
          if (!apps.length) { input.store.update(runId, { state: 'error', detail: 'This project has no iOS or Android app Specrails can test.' }); return changed() }
          const prepared = await deps.builder.prepare(input.targetPath, apps.filter((app) => platforms.includes(app.platform)), (line) => log(line), (pid) => watch?.setPid(pid))
          if (prepared && prepared.outcome !== 'built') { input.store.update(runId, { state: 'error', detail: 'detail' in prepared ? prepared.detail : 'The dependencies could not be installed.' }); return changed() }
          const device: Partial<Record<MobilePlatform, string>> = {}
          if (scopes.includes('device')) {
            for (const platform of platforms) {
              const id = await (platform === 'ios' ? deps.device.ios() : deps.device.android()).catch(() => null)
              if (id) device[platform] = id
              else log(`No ${platform === 'ios' ? 'iOS simulator' : 'Android emulator'} for the device tests: they are left out.`, 'stderr')
            }
          }
          const schemes: Record<string, string> = {}
          const flavor: Record<string, string | null> = {}
          for (const app of apps) {
            if (app.platform === 'ios' && app.stack !== 'flutter' && app.stack !== 'expo') { const scheme = await deps.builder.scheme(input.targetPath, app).catch(() => null); if (scheme) schemes[app.root] = scheme }
            if (app.platform === 'android') flavor[`${app.root}:${app.gradleModule ?? 'app'}`] = deps.builder.flavor(input.targetPath, app)
          }
          let packageJson = null
          try { packageJson = JSON.parse(fs.readFileSync(path.join(input.targetPath, 'package.json'), 'utf8')) } catch { /* not a JavaScript app */ }
          const plans = testSuitesFor({ apps, platforms, scopes, exists: (relative) => fs.existsSync(path.join(input.targetPath, relative)), packageJson, schemes, device, reportDir, derivedDataPath: deps.builder.derivedData(input.targetPath), flavor })
          if (!plans.length) { input.store.update(runId, { state: 'error', detail: 'No test suite to run: the project has no tests Specrails recognises (XCTest in the app scheme, Gradle test or androidTest sources, Flutter test/, Jest).' }); return changed() }
          const suites: TestSuiteResult[] = []
          for (const plan of plans) {
            // The simulator stays booted while its suite runs (its window closing would shut it down).
            const held = plan.scope === 'device' && plan.platform === 'ios' && device.ios ? deps.holdDevice?.(device.ios) : undefined
            try {
              const result = await runSuite(plan, input.targetPath, reportDir, log, (pid) => watch?.setPid(pid), device.android ?? null)
              suites.push(result)
              log(suiteSummary(result), result.status === 'passed' || result.status === 'skipped' ? 'stdout' : 'stderr')
              for (const failure of result.failures.slice(0, 10)) log(`  ✗ ${failure.name}${failure.file ? ` (${failure.file}${failure.line ? `:${failure.line}` : ''})` : ''}: ${failure.message.split('\n')[0]}`, 'stderr')
              input.store.update(runId, { suites })
              changed()
            } finally { held?.release() }
          }
          const ran = suites.filter((suite) => suite.status !== 'skipped')
          const state: MobileTestSuiteRun['state'] = suites.some((suite) => suite.status === 'failed') ? 'failed' : ran.length && ran.every((suite) => suite.status === 'passed') ? 'passed' : 'error'
          input.store.update(runId, { state, detail: state === 'error' ? (suites.find((suite) => suite.status === 'error')?.detail ?? 'No suite reported results.') : null })
          return changed()
        } catch (error) {
          input.store.update(runId, { state: 'error', detail: (error as Error).message.split('\n')[0] ?? 'The tests could not run.' })
          return changed()
        } finally {
          fs.rmSync(reportDir, { recursive: true, force: true })
          const run = input.store.get(runId)
          watch?.setPid(0)
          watch?.finish(run?.state === 'passed' ? 'exited' : 'failed', run?.state === 'passed' ? undefined : (run?.detail ?? 'Some tests failed.'))
        }
      })()
      return { runId, done }
    },
  }
}
export type MobileTests = ReturnType<typeof createMobileTests>
