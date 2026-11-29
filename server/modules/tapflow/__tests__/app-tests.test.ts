import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { gradleReportDir, parseFlutterMachine, parseJestJson, parseJUnitReports, parseXcresult, suiteSummary, testSuitesFor } from '../app-tests'
import type { MobileApp } from '../mobile-project'

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, '__fixtures__', 'app-tests', name), 'utf8')
const plan = (kind: Parameters<typeof parseXcresult>[0]['kind'], label = 'Suite') => ({ kind, platform: null, label, argv: ['run'] })

describe('[spec:mobile-app-tests/run-app-tests] which suites a project has', () => {
  const base = { platforms: ['ios', 'android'] as const, scopes: ['unit', 'device'] as const, packageJson: null, schemes: {}, device: {}, reportDir: '/reports', derivedDataPath: '/dd' }
  it('tests a native app: XCTest on the simulator, Gradle unit and instrumented tests', () => {
    const apps: MobileApp[] = [{ platform: 'ios', stack: 'xcode', root: '', xcodeContainer: 'Shop.xcodeproj' }, { platform: 'android', stack: 'gradle', root: 'android', gradleModule: 'app' }]
    const plans = testSuitesFor({ ...base, apps, schemes: { '': 'Shop' }, device: { ios: 'U1', android: 'emulator-5554' }, exists: (relative) => ['android/app/src/test', 'android/app/src/androidTest'].includes(relative) })
    expect(plans.map((entry) => [entry.kind, entry.scope, entry.cwd])).toEqual([['xctest', 'device', ''], ['gradle-unit', 'unit', 'android'], ['gradle-device', 'device', 'android']])
    expect(plans[0]!.argv).toEqual(expect.arrayContaining(['test', '-project', 'Shop.xcodeproj', '-scheme', 'Shop', '-destination', 'platform=iOS Simulator,id=U1', '-resultBundlePath', '/reports/ios.xcresult', 'CODE_SIGNING_ALLOWED=NO']))
    expect(plans[1]!.argv).toEqual(['./gradlew', ':app:testDebugUnitTest', '--continue'])
    expect(gradleReportDir(plans[1]!)).toBe('android/app/build/test-results/testDebugUnitTest')
    expect(gradleReportDir(plans[2]!)).toBe('android/app/build/outputs/androidTest-results/connected')
    // Unit tests only: nothing on a device.
    expect(testSuitesFor({ ...base, apps, scopes: ['unit'], schemes: { '': 'Shop' }, device: { ios: 'U1' }, exists: () => true }).map((entry) => entry.kind)).toEqual(['gradle-unit'])
  })

  it('tests Flutter and JavaScript apps once, whatever the platforms', () => {
    const flutter: MobileApp[] = [{ platform: 'ios', stack: 'flutter', root: '' }, { platform: 'android', stack: 'flutter', root: '' }]
    expect(testSuitesFor({ ...base, apps: flutter, exists: (relative) => relative === 'test' }).map((entry) => entry.argv.join(' '))).toEqual(['flutter test --machine'])
    const rn: MobileApp[] = [{ platform: 'ios', stack: 'react-native', root: 'ios', xcodeContainer: 'App.xcworkspace' }]
    const plans = testSuitesFor({ ...base, apps: rn, platforms: ['ios'], packageJson: { devDependencies: { jest: '^29' } }, exists: () => false })
    expect(plans.map((entry) => entry.kind)).toEqual(['jest'])
    expect(plans[0]!.argv).toEqual(['npx', 'jest', '--ci', '--json', '--outputFile=/reports/jest.json'])
  })
})

describe('[spec:mobile-app-tests/test-results] reading the reports', () => {
  it('reads an .xcresult: counts, and each failure with its file and line', () => {
    const result = parseXcresult(plan('xctest', 'XCTest (iOS simulator)'), fixture('xcresult-summary.json'), fixture('xcresult-tests.json'))
    expect(result).toMatchObject({ status: 'failed', total: 78, passed: 76, failed: 2, skipped: 0 })
    expect(result.durationMs).toBeGreaterThan(0)
    expect(result.failures[0]).toMatchObject({ file: expect.stringMatching(/\.swift$/), line: expect.any(Number) })
    expect(result.failures[0]!.name).toMatch(/Tests\/.+\(\)$/)
    expect(result.failures[0]!.message).not.toMatch(/^\w+\.swift:\d+/)
    expect(suiteSummary(result)).toBe('XCTest (iOS simulator): 76 of 78 passed, 2 failed')
  })

  it('reads Gradle JUnit reports and points at the project\'s own frame', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.shop.CartTest" tests="3" skipped="1" failures="1" errors="0" time="0.12">
  <testcase name="total" classname="com.shop.CartTest" time="0.05">
    <failure message="expected:&lt;3&gt; but was:&lt;2&gt;" type="java.lang.AssertionError">java.lang.AssertionError: expected:&lt;3&gt; but was:&lt;2&gt;
	at org.junit.Assert.fail(Assert.java:89)
	at com.shop.CartTest.total(CartTest.kt:12)</failure>
  </testcase>
  <testcase name="empty" classname="com.shop.CartTest" time="0.01"/>
  <testcase name="later" classname="com.shop.CartTest" time="0"><skipped/></testcase>
</testsuite>`
    const result = parseJUnitReports(plan('gradle-unit', 'Android unit tests'), [xml], 'com.shop')
    expect(result).toMatchObject({ status: 'failed', total: 3, passed: 1, failed: 1, skipped: 1, durationMs: 60 })
    expect(result.failures).toEqual([{ name: 'com.shop.CartTest.total', message: 'expected:<3> but was:<2>', file: 'CartTest.kt', line: 12 }])
    expect(parseJUnitReports(plan('gradle-unit'), []).status).toBe('skipped')
  })

  it('reads flutter test --machine without its hidden loading tests', () => {
    const passing = parseFlutterMachine(plan('flutter', 'Flutter tests'), fixture('flutter-machine.jsonl'))
    expect(passing).toMatchObject({ status: 'passed', failed: 0 })
    expect(passing.total).toBeGreaterThan(40)
    expect(passing.total).toBeLessThan(92)
    const failing = parseFlutterMachine(plan('flutter'), [
      JSON.stringify({ type: 'testStart', test: { id: 7, name: 'cart total', url: 'file:///repo/test/cart_test.dart', line: 21 } }),
      JSON.stringify({ type: 'error', testID: 7, error: 'Expected: <3>\n  Actual: <2>' }),
      JSON.stringify({ type: 'testDone', testID: 7, result: 'failure', skipped: false, hidden: false }),
      JSON.stringify({ type: 'done', success: false, time: 900 }),
    ].join('\n'))
    expect(failing).toMatchObject({ status: 'failed', total: 1, failed: 1, durationMs: 900 })
    expect(failing.failures).toEqual([{ name: 'cart total', message: 'Expected: <3>\n  Actual: <2>', file: 'test/cart_test.dart', line: 21 }])
    // A location inside flutter_test (a testWidgets helper) falls back to the test's own file.
    const helper = parseFlutterMachine(plan('flutter'), [
      JSON.stringify({ type: 'suite', suite: { id: 2, path: '/repo/integration_test/booking_test.dart' } }),
      JSON.stringify({ type: 'testStart', test: { id: 8, suiteID: 2, name: 'Create booking', url: 'file:///home/.pub-cache/hosted/flutter_test/src/widget_tester.dart', line: 174 } }),
      JSON.stringify({ type: 'testDone', testID: 8, result: 'failure', skipped: false, hidden: false }),
    ].join('\n'))
    expect(helper.failures[0]).toMatchObject({ file: 'integration_test/booking_test.dart', line: null })
  })

  it('reads Jest --json, a failed assertion and a test file that did not run', () => {
    expect(parseJestJson(plan('jest', 'Jest'), fixture('jest.json'), '/repo')).toMatchObject({ status: 'passed', total: 1, passed: 1 })
    const report = JSON.stringify({ numTotalTests: 2, numPassedTests: 1, numFailedTests: 1, numPendingTests: 0, startTime: 1000, testResults: [
      { name: '/repo/__tests__/Cart.test.tsx', endTime: 1400, assertionResults: [{ fullName: 'Cart total', status: 'failed', failureMessages: ['\u001b[31mExpected 3, received 2\u001b[39m\n    at Object.<anonymous> (/repo/__tests__/Cart.test.tsx:9:5)'], location: null }, { fullName: 'Cart empty', status: 'passed' }] },
      { name: '/repo/__tests__/Broken.test.tsx', message: 'SyntaxError: Unexpected token', assertionResults: [] },
    ] })
    const result = parseJestJson(plan('jest'), report, '/repo')
    expect(result).toMatchObject({ status: 'failed', total: 2, durationMs: 400 })
    expect(result.failures).toEqual([
      { name: 'Cart total', message: 'Expected 3, received 2\n    at Object.<anonymous> (/repo/__tests__/Cart.test.tsx:9:5)', file: '__tests__/Cart.test.tsx', line: 9 },
      { name: '__tests__/Broken.test.tsx', message: 'SyntaxError: Unexpected token', file: '__tests__/Broken.test.tsx', line: null },
    ])
  })
})
