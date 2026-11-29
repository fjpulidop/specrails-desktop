import { describe, expect, it } from 'vitest'
import { androidLintReport, gradleTaskMissing, parseAndroidLintXml, parseCheckstyleXml, parseDartAnalyzeMachine, parseEslintJson, parseSpotlessOutput, parseSwiftlintJson, suiteSummary, testSuitesFor } from '../app-tests'
import type { MobileApp } from '../mobile-project'

const plan = (kind: Parameters<typeof parseSwiftlintJson>[0]['kind'], label = 'Lint') => ({ kind, platform: null, label, argv: ['lint'] })
const base = { platforms: ['ios', 'android'] as const, scopes: ['lint'] as const, packageJson: null, schemes: {}, device: {}, reportDir: '/reports', derivedDataPath: '/dd' }

describe('[spec:mobile-app-tests/lint-checks] which linters a project set up', () => {
  it('runs only the linters the project chose', () => {
    const apps: MobileApp[] = [{ platform: 'ios', stack: 'xcode', root: '', xcodeContainer: 'Shop.xcodeproj' }, { platform: 'android', stack: 'gradle', root: 'android', gradleModule: 'app' }]
    const plans = testSuitesFor({ ...base, apps, exists: (relative) => relative === '.swiftlint.yml', gradleText: { android: 'plugins { id("io.gitlab.arturbosch.detekt") }\nlibs.plugins.spotless' } })
    expect(plans.map((entry) => [entry.kind, entry.cwd, entry.argv.slice(0, 2).join(' ')])).toEqual([
      ['swiftlint', '', 'swiftlint lint'], ['android-lint', 'android', './gradlew :app:lintDebug'], ['detekt', 'android', './gradlew detekt'], ['spotless', 'android', './gradlew spotlessCheck'],
    ])
    expect(androidLintReport(plans[1]!)).toBe('android/app/build/reports/lint-results-debug.xml')
    // No .swiftlint.yml, no linter plugin: only Android Lint, which every Android app has.
    expect(testSuitesFor({ ...base, apps, exists: () => false }).map((entry) => entry.kind)).toEqual(['android-lint'])
    // Tests only: no linter.
    expect(testSuitesFor({ ...base, apps, scopes: ['unit'], exists: () => true }).some((entry) => entry.scope === 'lint')).toBe(false)
  })

  it('Flutter gets the Dart analyzer, a JavaScript app ESLint when it depends on it', () => {
    const flutter: MobileApp[] = [{ platform: 'ios', stack: 'flutter', root: '' }]
    expect(testSuitesFor({ ...base, apps: flutter, exists: () => false }).map((entry) => entry.argv.join(' '))).toEqual(['dart analyze --format=machine'])
    const rn: MobileApp[] = [{ platform: 'ios', stack: 'react-native', root: 'ios', xcodeContainer: 'App.xcworkspace' }]
    expect(testSuitesFor({ ...base, apps: rn, platforms: ['ios'], packageJson: { devDependencies: { eslint: '^8' } }, exists: () => false }).map((entry) => entry.kind)).toEqual(['eslint'])
  })
})

describe('[spec:mobile-app-tests/lint-checks] reading what linters report', () => {
  it('SwiftLint: errors fail, warnings are listed, paths relative to the project', () => {
    const json = JSON.stringify([
      { file: '/repo/Shop/Cart.swift', line: 12, severity: 'Warning', rule_id: 'line_length', reason: 'Line should be 120 characters or less' },
      { file: '/repo/Shop/Pay.swift', line: 3, severity: 'Error', rule_id: 'force_cast', reason: 'Force casts should be avoided' },
    ])
    const result = parseSwiftlintJson(plan('swiftlint', 'SwiftLint'), json, '/repo')
    expect(result).toMatchObject({ status: 'failed', total: 2, failed: 1, issues: { errors: 1, warnings: 1 } })
    expect(result.failures[0]).toEqual({ name: 'force_cast', message: 'Force casts should be avoided', file: 'Shop/Pay.swift', line: 3, severity: 'error' })
    expect(suiteSummary(result)).toBe('SwiftLint: 1 error, 1 warning')
    expect(parseSwiftlintJson(plan('swiftlint'), '[]', '/repo')).toMatchObject({ status: 'passed', total: 0 })
  })

  it('Dart analyzer machine lines, ESLint JSON', () => {
    const dart = parseDartAnalyzeMachine(plan('dart-analyze'), 'Analyzing app...\nINFO|LINT|PREFER_CONST_CONSTRUCTORS|/repo/lib/main.dart|10|5|20|Use \'const\' with the constructor.\nERROR|COMPILE_TIME_ERROR|UNDEFINED_IDENTIFIER|/repo/lib/cart.dart|3|1|4|Undefined name \'x\'.\n', '/repo')
    expect(dart).toMatchObject({ status: 'failed', issues: { errors: 1, warnings: 1 } })
    expect(dart.failures[0]).toMatchObject({ name: 'undefined_identifier', file: 'lib/cart.dart', line: 3 })
    const eslint = parseEslintJson(plan('eslint'), JSON.stringify([{ filePath: '/repo/App.tsx', messages: [{ ruleId: 'no-unused-vars', severity: 1, message: '\'x\' is defined but never used.', line: 4 }] }]), '/repo')
    expect(eslint).toMatchObject({ status: 'passed', issues: { errors: 0, warnings: 1 }, failures: [{ file: 'App.tsx', line: 4, severity: 'warning' }] })
  })

  it('Android Lint XML and checkstyle (detekt, ktlint)', () => {
    const lint = parseAndroidLintXml(plan('android-lint'), `<issues format="6">
  <issue id="HardcodedText" severity="Warning" message="Hardcoded string &quot;Save&quot;, should use @string resource" category="Internationalization">
    <location file="/repo/app/src/main/res/layout/main.xml" line="22" column="9"/>
  </issue>
  <issue id="MissingPermission" severity="Error" message="Call requires permission" category="Correctness"><location file="/repo/app/src/main/java/Shop.kt" line="40"/></issue>
  <issue id="UsingOnClickInXml" severity="Information" message="info"><location file="/repo/a.xml"/></issue>
</issues>`, '/repo')
    expect(lint).toMatchObject({ status: 'failed', issues: { errors: 1, warnings: 1 } })
    expect(lint.failures.map((failure) => [failure.name, failure.file, failure.line])).toEqual([['MissingPermission', 'app/src/main/java/Shop.kt', 40], ['HardcodedText', 'app/src/main/res/layout/main.xml', 22]])
    expect(lint.failures[1]!.message).toBe('Hardcoded string "Save", should use @string resource')
    const checkstyle = parseCheckstyleXml(plan('detekt'), ['<checkstyle><file name="/repo/app/Cart.kt"><error line="7" column="1" severity="warning" message="Function too long" source="detekt.LongMethod"/></file></checkstyle>'], '/repo')
    expect(checkstyle.failures).toEqual([{ name: 'LongMethod', message: 'Function too long', file: 'app/Cart.kt', line: 7, severity: 'warning' }])
  })

  it('Spotless: each unformatted file is an error; a project without the task is not an error', () => {
    const output = `> Task :app:spotlessKotlinCheck FAILED
FAILURE: Build failed with an exception.
* What went wrong:
Execution failed for task ':app:spotlessKotlinCheck'.
> The following files had format violations:
      app/src/main/java/com/shop/Cart.kt
          @@ -1,3 +1,3 @@
      app/src/main/java/com/shop/Pay.kt
  Run './gradlew :app:spotlessApply' to fix these violations.`
    const result = parseSpotlessOutput(plan('spotless'), output, '/repo')
    expect(result).toMatchObject({ status: 'failed', issues: { errors: 2, warnings: 0 } })
    expect(result.failures.map((failure) => failure.file)).toEqual(['app/src/main/java/com/shop/Cart.kt', 'app/src/main/java/com/shop/Pay.kt'])
    expect(gradleTaskMissing("Task 'spotlessCheck' not found in root project 'shop'.")).toBe(true)
    expect(gradleTaskMissing('BUILD SUCCESSFUL')).toBe(false)
  })
})
