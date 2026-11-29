/**
 * The app's own tests (OpenSpec change `add-mobile-app-tests`): which suites a mobile project has, the commands that
 * run them, and the reports they leave, read into one result shape. Pure: commands and report texts come in, results
 * go out (the runs live in `adapters/mobile-tests.ts`).
 */
import type { MobileApp, MobilePlatform } from './mobile-project'

export type TestSuiteKind = 'xctest' | 'gradle-unit' | 'gradle-device' | 'flutter' | 'flutter-device' | 'jest'
  | 'swiftlint' | 'android-lint' | 'detekt' | 'ktlint' | 'spotless' | 'dart-analyze' | 'eslint'
/** `unit`: runs on this Mac; `device`: needs the simulator or emulator; `lint`: the project's linters and analyzers. */
export type TestScope = 'unit' | 'device' | 'lint'
export const LINT_KINDS: readonly TestSuiteKind[] = ['swiftlint', 'android-lint', 'detekt', 'ktlint', 'spotless', 'dart-analyze', 'eslint']

export interface TestFailure {
  /** The test, as the framework names it (`CartTests/testTotal()`, `com.shop.CartTest.total`). */
  name: string
  message: string
  /** Where it failed in the project's code, when the report says. */
  file: string | null
  line: number | null
  /** Linters: an error fails the suite, a warning is listed only. Absent for tests (always a failure). */
  severity?: 'error' | 'warning'
}

export interface TestSuiteResult {
  kind: TestSuiteKind
  platform: MobilePlatform | null
  label: string
  /** `skipped`: the project has no such tests (or the scheme no test action). */
  status: 'passed' | 'failed' | 'error' | 'skipped'
  total: number
  passed: number
  failed: number
  skipped: number
  durationMs: number
  failures: TestFailure[]
  /** Why it could not run or report (a build error, a missing tool), when it did not. */
  detail: string | null
  command: string
  /** Linters: issues by severity (`total` counts both, `failed` the errors). */
  issues?: { errors: number; warnings: number }
}

export interface TestSuitePlan {
  kind: TestSuiteKind
  platform: MobilePlatform | null
  label: string
  scope: TestScope
  /** Relative to the working copy. */
  cwd: string
  argv: string[]
}

/** The suites to run for the project's apps on `platforms`, in `scopes`; platform-independent suites once. */
export function testSuitesFor(input: {
  apps: readonly MobileApp[]
  platforms: readonly MobilePlatform[]
  scopes: readonly TestScope[]
  /** Facts about the working copy (relative paths). */
  exists: (relative: string) => boolean
  packageJson: { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | null
  /** iOS: the scheme to test (the app's). */
  schemes: Partial<Record<string, string>>
  /** iOS: the simulator, Android: the emulator serial (device suites need them). */
  device: Partial<Record<MobilePlatform, string>>
  /** Where reports are written (outside the working copy). */
  reportDir: string
  derivedDataPath: string
  flavor?: Partial<Record<string, string | null>>
  /** The text of the Gradle build files under an app's root (`settings` and every `build.gradle[.kts]`), keyed by root. */
  gradleText?: Partial<Record<string, string>>
}): TestSuitePlan[] {
  const plans: TestSuitePlan[] = []
  const wants = (scope: TestScope) => input.scopes.includes(scope)
  const flutter = input.apps.some((app) => app.stack === 'flutter')
  const js = input.apps.some((app) => app.stack === 'react-native' || app.stack === 'expo')
  // Platform-independent first: they are fast and need no device.
  if (flutter && wants('unit') && input.exists('test')) plans.push({ kind: 'flutter', platform: null, label: 'Flutter tests', scope: 'unit', cwd: '', argv: ['flutter', 'test', '--machine'] })
  const deps = { ...input.packageJson?.dependencies, ...input.packageJson?.devDependencies }
  if (js && wants('unit') && (deps.jest || /\bjest\b/.test(input.packageJson?.scripts?.test ?? ''))) {
    plans.push({ kind: 'jest', platform: null, label: 'Jest', scope: 'unit', cwd: '', argv: ['npx', 'jest', '--ci', '--json', `--outputFile=${input.reportDir}/jest.json`] })
  }
  if (wants('lint')) {
    // Linters the project set up: never one it did not choose (its config or its build files say so).
    if (flutter) plans.push({ kind: 'dart-analyze', platform: null, label: 'Dart analyzer', scope: 'lint', cwd: '', argv: ['dart', 'analyze', '--format=machine'] })
    if (js && deps.eslint) plans.push({ kind: 'eslint', platform: null, label: 'ESLint', scope: 'lint', cwd: '', argv: ['npx', 'eslint', '.', '-f', 'json', '-o', `${input.reportDir}/eslint.json`] })
    if (input.platforms.includes('ios')) {
      const ios = input.apps.find((app) => app.platform === 'ios' && (app.stack === 'xcode' || app.stack === 'react-native'))
      const configDir = ios ? ['', ios.root].find((dir) => input.exists([dir, '.swiftlint.yml'].filter(Boolean).join('/'))) : undefined
      if (configDir !== undefined) plans.push({ kind: 'swiftlint', platform: 'ios', label: 'SwiftLint', scope: 'lint', cwd: configDir, argv: ['swiftlint', 'lint', '--reporter', 'json', '--quiet', '--output', `${input.reportDir}/swiftlint.json`] })
    }
    const android = input.platforms.includes('android') ? input.apps.find((app) => app.platform === 'android' && app.stack === 'gradle') : undefined
    if (android) {
      const module = android.gradleModule ?? 'app'
      const flavor = input.flavor?.[`${android.root}:${module}`] ?? null
      const variant = `${flavor ? flavor.charAt(0).toUpperCase() + flavor.slice(1) : ''}Debug`
      const gradle = input.gradleText?.[android.root] ?? ''
      plans.push({ kind: 'android-lint', platform: 'android', label: 'Android Lint', scope: 'lint', cwd: android.root, argv: ['./gradlew', `:${module}:lint${variant}`, '--continue'] })
      if (/io\.gitlab\.arturbosch\.detekt|\bdetekt\s*[({]/.test(gradle)) plans.push({ kind: 'detekt', platform: 'android', label: 'detekt', scope: 'lint', cwd: android.root, argv: ['./gradlew', 'detekt', '--continue'] })
      if (/org\.jlleitschuh\.gradle\.ktlint/.test(gradle)) plans.push({ kind: 'ktlint', platform: 'android', label: 'ktlint', scope: 'lint', cwd: android.root, argv: ['./gradlew', 'ktlintCheck', '--continue'] })
      // Spotless (often ktlint through it): a catalog can declare it without applying it; Gradle says which.
      if (/spotless/i.test(gradle)) plans.push({ kind: 'spotless', platform: 'android', label: 'Spotless (format)', scope: 'lint', cwd: android.root, argv: ['./gradlew', 'spotlessCheck', '--continue'] })
    }
  }
  for (const platform of input.platforms) {
    const app = input.apps.find((candidate) => candidate.platform === platform)
    if (!app) continue
    if (app.stack === 'flutter') {
      const id = input.device[platform]
      if (wants('device') && id && input.exists('integration_test')) plans.push({ kind: 'flutter-device', platform, label: `Flutter integration tests (${platform === 'ios' ? 'iOS' : 'Android'})`, scope: 'device', cwd: '', argv: ['flutter', 'test', 'integration_test', '--machine', '-d', id] })
      continue
    }
    if (app.stack === 'expo') continue
    if (platform === 'ios') {
      const scheme = input.schemes[app.root]
      const udid = input.device.ios
      if (!wants('device') || !scheme || !udid) continue
      const container = app.xcodeContainer ? [app.xcodeContainer.endsWith('.xcworkspace') ? '-workspace' : '-project', app.xcodeContainer] : []
      plans.push({
        kind: 'xctest', platform, label: 'XCTest (iOS simulator)', scope: 'device', cwd: app.root,
        argv: ['xcodebuild', 'test', ...container, '-scheme', scheme, '-destination', `platform=iOS Simulator,id=${udid}`, '-derivedDataPath', input.derivedDataPath,
          '-resultBundlePath', `${input.reportDir}/ios.xcresult`, '-skipPackagePluginValidation', '-skipMacroValidation', 'CODE_SIGNING_ALLOWED=NO', 'COMPILER_INDEX_STORE_ENABLE=NO'],
      })
      continue
    }
    const module = app.gradleModule ?? 'app'
    const flavor = input.flavor?.[`${app.root}:${module}`] ?? null
    const variant = `${flavor ? flavor.charAt(0).toUpperCase() + flavor.slice(1) : ''}Debug`
    const moduleDir = [app.root, module].filter(Boolean).join('/')
    const hasUnit = input.exists(`${moduleDir}/src/test`) || input.exists(`${moduleDir}/src/testDebug`)
    const hasDevice = input.exists(`${moduleDir}/src/androidTest`)
    if (wants('unit') && hasUnit) plans.push({ kind: 'gradle-unit', platform, label: 'Android unit tests', scope: 'unit', cwd: app.root, argv: ['./gradlew', `:${module}:test${variant}UnitTest`, '--continue'] })
    if (wants('device') && hasDevice && input.device.android) plans.push({ kind: 'gradle-device', platform, label: 'Android instrumented tests (emulator)', scope: 'device', cwd: app.root, argv: ['./gradlew', `:${module}:connected${variant}AndroidTest`, '--continue'] })
  }
  return plans
}

/** Where Android Lint leaves its XML report for a `:module:lint<Variant>` plan, relative to the working copy. */
export function androidLintReport(plan: TestSuitePlan): string {
  const [, module, task] = plan.argv[1]!.split(':')
  const variant = task!.replace(/^lint/, '')
  const moduleDir = [plan.cwd, module].filter(Boolean).join('/')
  return `${moduleDir}/build/reports/lint-results-${variant.charAt(0).toLowerCase()}${variant.slice(1)}.xml`
}

/** Where a Gradle suite leaves its JUnit XML, relative to the working copy. */
export function gradleReportDir(plan: TestSuitePlan): string {
  const task = plan.argv[1]!.split(':').pop()!
  const module = plan.argv[1]!.split(':')[1]!
  const moduleDir = [plan.cwd, module].filter(Boolean).join('/')
  return plan.kind === 'gradle-unit' ? `${moduleDir}/build/test-results/${task}` : `${moduleDir}/build/outputs/androidTest-results/connected`
}

const blank = (plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>): TestSuiteResult => ({
  kind: plan.kind, platform: plan.platform, label: plan.label, status: 'passed', total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0, failures: [], detail: null, command: plan.argv.join(' '),
})
const settle = (result: TestSuiteResult): TestSuiteResult => ({ ...result, status: result.failed ? 'failed' : result.total ? 'passed' : 'skipped', failures: result.failures.slice(0, 50) })
const LOCATION = /([\w./+-]+\.(?:swift|m|mm|kt|java|dart|tsx?|jsx?)):(\d+)/

// ── XCTest: `xcresulttool get test-results summary` and `tests` ─────────────

interface XcNode { name?: string; nodeType?: string; nodeIdentifier?: string; result?: string; children?: XcNode[] }

/** An `.xcresult` read with `xcresulttool get test-results summary` (counts) and `tests` (each failure's file:line). */
export function parseXcresult(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, summaryJson: string, testsJson: string | null): TestSuiteResult {
  const result = blank(plan)
  const summary = JSON.parse(summaryJson) as { passedTests?: number; failedTests?: number; skippedTests?: number; expectedFailures?: number; startTime?: number; finishTime?: number; testFailures?: Array<{ testIdentifierString?: string; failureText?: string; targetName?: string }> }
  result.passed = (summary.passedTests ?? 0) + (summary.expectedFailures ?? 0)
  result.failed = summary.failedTests ?? 0
  result.skipped = summary.skippedTests ?? 0
  result.total = result.passed + result.failed + result.skipped
  result.durationMs = summary.startTime && summary.finishTime ? Math.round((summary.finishTime - summary.startTime) * 1000) : 0
  // Each failure's first message names its file and line ("CartTests.swift:48: XCTAssertEqual failed…").
  const located = new Map<string, string>()
  if (testsJson) {
    const walk = (node: XcNode) => {
      if (node.nodeType === 'Test Case' && node.result === 'Failed' && node.nodeIdentifier) {
        const message = node.children?.find((child) => child.nodeType === 'Failure Message')?.name
        if (message) located.set(node.nodeIdentifier, message)
      }
      for (const child of node.children ?? []) walk(child)
    }
    try { for (const node of (JSON.parse(testsJson) as { testNodes?: XcNode[] }).testNodes ?? []) walk(node) } catch { /* counts only */ }
  }
  result.failures = (summary.testFailures ?? []).map((failure) => {
    const name = failure.testIdentifierString ?? 'unknown test'
    const where = located.get(name) ?? ''
    const location = LOCATION.exec(where)
    const message = (location ? where.slice(where.indexOf(location[0]) + location[0].length).replace(/^:\s*/, '') : failure.failureText ?? '').trim()
    return { name, message: message.slice(0, 2000), file: location?.[1] ?? null, line: location ? Number(location[2]) : null }
  })
  return settle(result)
}

// ── JUnit XML (Gradle) ───────────────────────────────────────────────────────

const unescapeXml = (value: string) => value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, '\n').replace(/&amp;/g, '&')

/** Gradle's JUnit reports (one XML per test class, unit or connected), merged into one result. */
export function parseJUnitReports(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, xmls: readonly string[], appPackage?: string): TestSuiteResult {
  const result = blank(plan)
  for (const xml of xmls) {
    for (const match of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const attrs = match[1] ?? ''
      const name = unescapeXml(/\bname="([^"]*)"/.exec(attrs)?.[1] ?? 'test')
      const classname = unescapeXml(/\bclassname="([^"]*)"/.exec(attrs)?.[1] ?? '')
      result.durationMs += Math.round(Number(/\btime="([\d.]+)"/.exec(attrs)?.[1] ?? 0) * 1000)
      result.total++
      const inner = match[2] ?? ''
      const failure = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(inner)
      if (failure) {
        result.failed++
        const body = unescapeXml(failure[3] ?? '')
        const message = unescapeXml(/\bmessage="([^"]*)"/.exec(failure[2] ?? '')?.[1] ?? body.split('\n')[0] ?? '')
        // The first stack frame in the project's own code ("at com.shop.CartTest.total(CartTest.kt:12)").
        const frames = [...body.matchAll(/at ([\w$.]+)\(([\w.]+\.(?:kt|java)):(\d+)\)/g)]
        const own = frames.find((frame) => (appPackage && frame[1]!.startsWith(appPackage)) || (classname && frame[1]!.startsWith(classname))) ?? frames[0]
        result.failures.push({ name: classname ? `${classname}.${name}` : name, message: message.trim().slice(0, 2000), file: own?.[2] ?? null, line: own ? Number(own[3]) : null })
      } else if (/<skipped\b/.test(inner)) result.skipped++
      else result.passed++
    }
  }
  return settle(result)
}

// ── flutter test --machine ───────────────────────────────────────────────────

/** `flutter test --machine` output (one JSON event per line; the "loading" pseudo-tests are hidden). */
export function parseFlutterMachine(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, output: string): TestSuiteResult {
  const result = blank(plan)
  const tests = new Map<number, { name: string; url: string | null; line: number | null; suite: number | null }>()
  const suites = new Map<number, string>()
  // A location inside a package (flutter_test's widget_tester.dart) is not where the project's test is.
  const inProject = (url: string | null) => Boolean(url && url.startsWith('file://') && !/\/\.pub-cache\/|\/flutter\/packages\//.test(url))
  const errors = new Map<number, string[]>()
  for (const line of output.split('\n')) {
    if (!line.startsWith('{')) continue
    let event: Record<string, unknown>
    try { event = JSON.parse(line) as Record<string, unknown> } catch { continue }
    if (event.type === 'suite') {
      const suite = event.suite as { id: number; path?: string | null }
      if (suite.path) suites.set(suite.id, suite.path)
    } else if (event.type === 'testStart') {
      const test = event.test as { id: number; name: string; suiteID?: number; url?: string | null; root_url?: string | null; line?: number | null; root_line?: number | null }
      const [url, line] = inProject(test.root_url ?? null) ? [test.root_url!, test.root_line ?? null] : inProject(test.url ?? null) ? [test.url!, test.line ?? null] : [null, null]
      tests.set(test.id, { name: test.name, url, line, suite: test.suiteID ?? null })
    } else if (event.type === 'error') {
      const list = errors.get(event.testID as number) ?? []
      list.push(String(event.error ?? ''))
      errors.set(event.testID as number, list)
    } else if (event.type === 'testDone' && !event.hidden) {
      const test = tests.get(event.testID as number)
      result.total++
      if (event.skipped) result.skipped++
      else if (event.result === 'success') result.passed++
      else {
        result.failed++
        const located = test?.url ?? (test?.suite != null && suites.has(test.suite) ? `file://${suites.get(test.suite)}` : null)
        const file = located ? located.replace(/^file:\/\//, '').split('/').slice(-2).join('/') : null
        result.failures.push({ name: test?.name ?? `test ${event.testID}`, message: (errors.get(event.testID as number) ?? ['Failed']).join('\n').trim().slice(0, 2000), file, line: test?.line ?? null })
      }
    } else if (event.type === 'done' && typeof event.time === 'number') result.durationMs = event.time
  }
  return settle(result)
}

// ── Jest --json ──────────────────────────────────────────────────────────────

/** Jest's `--json` report. */
export function parseJestJson(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, json: string, root: string): TestSuiteResult {
  const result = blank(plan)
  const report = JSON.parse(json) as { numTotalTests?: number; numPassedTests?: number; numFailedTests?: number; numPendingTests?: number; startTime?: number; testResults?: Array<{ name: string; endTime?: number; message?: string; assertionResults?: Array<{ fullName: string; status: string; failureMessages?: string[]; location?: { line: number } | null }> }> }
  result.total = report.numTotalTests ?? 0
  result.passed = report.numPassedTests ?? 0
  result.failed = report.numFailedTests ?? 0
  result.skipped = report.numPendingTests ?? 0
  const ended = Math.max(0, ...(report.testResults ?? []).map((suite) => suite.endTime ?? 0))
  result.durationMs = report.startTime && ended ? ended - report.startTime : 0
  for (const suite of report.testResults ?? []) {
    const file = suite.name.startsWith(root) ? suite.name.slice(root.length).replace(/^\//, '') : suite.name
    for (const assertion of suite.assertionResults ?? []) {
      if (assertion.status !== 'failed') continue
      // eslint-disable-next-line no-control-regex
      const message = (assertion.failureMessages ?? []).join('\n').replace(/\x1b\[[0-9;]*m/g, '')
      const at = LOCATION.exec(message.split('\n').find((line) => line.includes(file)) ?? '')
      result.failures.push({ name: assertion.fullName, message: message.split('\n').slice(0, 12).join('\n').trim().slice(0, 2000), file, line: assertion.location?.line ?? (at ? Number(at[2]) : null) })
    }
    // A test file that failed to run at all (a syntax error) has no assertions but a message.
    if (!suite.assertionResults?.length && suite.message) result.failures.push({ name: file, message: suite.message.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 2000), file, line: null })
  }
  if (result.failures.length && !result.failed) result.failed = result.failures.length
  return settle(result)
}

/** One line per suite for a log, a card or an agent: "XCTest (iOS simulator): 76 of 80 passed, 4 failed". */
export function suiteSummary(suite: TestSuiteResult): string {
  if (suite.status === 'error') return `${suite.label}: did not run — ${suite.detail ?? 'see the output'}`
  if (suite.status === 'skipped') return `${suite.label}: no tests${suite.detail ? ` (${suite.detail})` : ''}`
  if (suite.issues) return `${suite.label}: ${suite.issues.errors} error${suite.issues.errors === 1 ? '' : 's'}, ${suite.issues.warnings} warning${suite.issues.warnings === 1 ? '' : 's'}`
  return `${suite.label}: ${suite.passed} of ${suite.total} passed${suite.failed ? `, ${suite.failed} failed` : ''}${suite.skipped ? `, ${suite.skipped} skipped` : ''}`
}


// ── Linters ──────────────────────────────────────────────────────────────────

const relativeTo = (root: string, file: string | null | undefined): string | null => {
  if (!file) return null
  const clean = file.replace(/^file:\/\//, '')
  const base = root.replace(/\/$/, '') + '/'
  return clean.startsWith(base) ? clean.slice(base.length) : clean
}

/** The issues of a linter as a suite: errors fail it, warnings are listed after them (at most `limit`). */
export function lintResult(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, issues: TestFailure[], limit = 500): TestSuiteResult {
  const errors = issues.filter((issue) => issue.severity === 'error')
  const warnings = issues.filter((issue) => issue.severity !== 'error')
  return {
    kind: plan.kind, platform: plan.platform, label: plan.label, status: errors.length ? 'failed' : 'passed',
    total: issues.length, passed: 0, failed: errors.length, skipped: 0, durationMs: 0,
    failures: [...errors, ...warnings].slice(0, limit), detail: null, command: plan.argv.join(' '),
    issues: { errors: errors.length, warnings: warnings.length },
  }
}

/** `swiftlint lint --reporter json`. */
export function parseSwiftlintJson(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, json: string, root: string): TestSuiteResult {
  const entries = JSON.parse(json || '[]') as Array<{ file?: string; line?: number; severity?: string; rule_id?: string; reason?: string }>
  return lintResult(plan, entries.map((entry) => ({ name: entry.rule_id ?? 'swiftlint', message: entry.reason ?? '', file: relativeTo(root, entry.file), line: entry.line ?? null, severity: /error/i.test(entry.severity ?? '') ? 'error' : 'warning' })))
}

/** `dart analyze --format=machine`: `SEVERITY|TYPE|CODE|FILE|LINE|COL|LENGTH|MESSAGE` (INFO is a lint: a warning here). */
export function parseDartAnalyzeMachine(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, output: string, root: string): TestSuiteResult {
  const issues: TestFailure[] = []
  for (const line of output.split('\n')) {
    const parts = line.split('|')
    if (parts.length < 8 || !/^(ERROR|WARNING|INFO)$/.test(parts[0]!)) continue
    issues.push({ name: parts[2]!.toLowerCase(), message: parts.slice(7).join('|').replace(/\\\|/g, '|'), file: relativeTo(root, parts[3]), line: Number(parts[4]) || null, severity: parts[0] === 'ERROR' ? 'error' : 'warning' })
  }
  return lintResult(plan, issues)
}

/** `eslint -f json`: severity 2 is an error, 1 a warning. */
export function parseEslintJson(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, json: string, root: string): TestSuiteResult {
  const files = JSON.parse(json) as Array<{ filePath: string; messages: Array<{ ruleId: string | null; severity: number; message: string; line?: number }> }>
  return lintResult(plan, files.flatMap((file) => file.messages.map((message) => ({ name: message.ruleId ?? 'eslint', message: message.message, file: relativeTo(root, file.filePath), line: message.line ?? null, severity: message.severity >= 2 ? 'error' as const : 'warning' as const }))))
}

const xmlAttr = (tag: string, name: string): string | null => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return match ? match[1]!.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, ' ').replace(/&amp;/g, '&') : null
}

/** Android Lint's XML report: each `<issue>` with its first `<location>` (Information is left out). */
export function parseAndroidLintXml(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, xml: string, root: string): TestSuiteResult {
  const issues: TestFailure[] = []
  for (const match of xml.matchAll(/<issue\b([^>]*)>([\s\S]*?)<\/issue>/g)) {
    const severity = xmlAttr(match[1]!, 'severity') ?? 'Warning'
    if (/information/i.test(severity)) continue
    const location = /<location\b([^>]*)\/?>/.exec(match[2]!)
    issues.push({ name: xmlAttr(match[1]!, 'id') ?? 'lint', message: xmlAttr(match[1]!, 'message') ?? '', file: relativeTo(root, location ? xmlAttr(location[1]!, 'file') : null), line: location ? Number(xmlAttr(location[1]!, 'line')) || null : null, severity: /error|fatal/i.test(severity) ? 'error' : 'warning' })
  }
  return lintResult(plan, issues)
}

/** Checkstyle XML (detekt, ktlint): `<file name>` with `<error line severity message source>`. */
export function parseCheckstyleXml(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, xmls: readonly string[], root: string): TestSuiteResult {
  const issues: TestFailure[] = []
  for (const xml of xmls) {
    for (const file of xml.matchAll(/<file\b([^>]*)>([\s\S]*?)<\/file>/g)) {
      const name = relativeTo(root, xmlAttr(file[1]!, 'name'))
      for (const error of file[2]!.matchAll(/<error\b([^>]*)\/?>/g)) {
        const source = xmlAttr(error[1]!, 'source') ?? plan.kind
        issues.push({ name: source.split('.').pop()!, message: xmlAttr(error[1]!, 'message') ?? '', file: name, line: Number(xmlAttr(error[1]!, 'line')) || null, severity: /error/i.test(xmlAttr(error[1]!, 'severity') ?? '') ? 'error' : 'warning' })
      }
    }
  }
  return lintResult(plan, issues)
}

/** A Gradle task the project does not have ("Task 'spotlessCheck' not found"): the linter is not set up. */
export function gradleTaskMissing(output: string): boolean {
  return /Task '[^']+' not found in (root )?project|Cannot locate tasks that match/.test(output)
}

/** `spotlessCheck`'s failure: each file with format violations is an error (`spotlessApply` fixes it). */
export function parseSpotlessOutput(plan: Pick<TestSuitePlan, 'kind' | 'platform' | 'label' | 'argv'>, output: string, root: string): TestSuiteResult {
  const issues: TestFailure[] = []
  const seen = new Set<string>()
  for (const match of output.matchAll(/^\s*(?:-\s*)?((?:\/|[\w.-]+\/)[^\s:]+\.(?:kt|kts|java|xml|gradle|md|json))\s*$/gm)) {
    const file = relativeTo(root, match[1]!)
    if (!file || seen.has(file)) continue
    seen.add(file)
    issues.push({ name: 'format', message: 'Not formatted as the project requires: ./gradlew spotlessApply fixes it.', file, line: null, severity: 'error' })
  }
  return lintResult(plan, issues)
}
