import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initDb } from '../../../db'
import { chooseScheme, createMobileBuilder, type StepRunner } from '../adapters/mobile-build'
import { createMobileTestHandlers } from '../adapters/mobile-handlers'
import { createMobileRunsStore } from '../adapters/mobile-runs-store'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const tempRepo = (tree: Record<string, string>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-repo-')); dirs.push(root)
  for (const [file, content] of Object.entries(tree)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), content) }
  return root
}
const IOS = { 'Shop.xcodeproj/project.pbxproj': 'productType = "com.apple.product-type.application";\nSDKROOT = iphoneos;\n' }
const SDK = { sdk: '/sdk', jdk: null }
const ANDROID = { 'settings.gradle.kts': '', 'app/build.gradle.kts': 'plugins { id("com.android.application") }' }

describe('chooseScheme', () => {
  it('prefers the scheme named like the container and skips test and pod schemes', () => {
    expect(chooseScheme(['ShopTests', 'Pods-Shop', 'Shop'], 'Shop.xcworkspace')).toBe('Shop')
    expect(chooseScheme(['Pods-App', 'App Dev', 'AppTests'], 'Shop.xcodeproj')).toBe('App Dev')
    expect(chooseScheme(['ShopTests'], 'Shop.xcodeproj')).toBeNull()
  })
})

describe('mobile builder', () => {
  /** A runner that "builds" by creating the artifact the plan expects. */
  const fakeRunner = (repo: string, artifact: string | null, code = 0): StepRunner & { argv: string[][] } => {
    const argv: string[][] = []
    return { argv, run: async (step) => { argv.push([...step]); if (artifact && code === 0) { fs.mkdirSync(path.dirname(path.join(repo, artifact)), { recursive: true }); fs.mkdirSync(path.join(repo, artifact), { recursive: true }) } return { code, tail: code ? 'error: Build input file cannot be found' : '' } } }
  }

  it('[spec:mobile-device-testing/build-outside-repo] resolves the scheme, builds the iOS app outside the working copy and returns the simulator .app', async () => {
    const repo = tempRepo({ ...IOS, '.specrails/mobile-build/ios/SourcePackages/checkouts/Pkg/.git/HEAD': 'ref' })
    const buildRoot = tempRepo({})
    // An old output of another working copy, unused for weeks, is pruned; this copy's leftover inside it is removed.
    const stale = path.join(buildRoot, 'stale0000000000')
    fs.mkdirSync(stale)
    fs.utimesSync(stale, new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() - 30 * 86_400_000))
    const argv: string[][] = []
    const runner: StepRunner = { run: async (step) => {
      argv.push([...step])
      fs.mkdirSync(path.join(step[step.indexOf('-derivedDataPath') + 1]!, 'Build/Products/Debug-iphonesimulator/Shop.app'), { recursive: true })
      return { code: 0, tail: '' }
    } }
    const result = await createMobileBuilder({ runner, schemes: async () => ['ShopTests', 'Shop'], buildRoot })(repo, ['ios'], () => {})
    const derived = argv[0]![argv[0]!.indexOf('-derivedDataPath') + 1]!
    expect(derived.startsWith(buildRoot)).toBe(true)
    expect(result).toEqual({ outcome: 'built', artifacts: [{ platform: 'ios', path: path.join(derived, 'Build/Products/Debug-iphonesimulator/Shop.app'), source: { stack: 'xcode', root: repo } }], timings: { 'ios.schemes': expect.any(Number), 'ios.xcodebuild': expect.any(Number) } })
    expect(argv[0]).toEqual(expect.arrayContaining(['-scheme', 'Shop']))
    expect(fs.existsSync(path.join(repo, '.specrails/mobile-build'))).toBe(false)
    expect(fs.existsSync(stale)).toBe(false)
    // The same working copy reuses its output (incremental builds).
    await createMobileBuilder({ runner, schemes: async () => ['Shop'], buildRoot })(repo, ['ios'], () => {})
    expect(argv[1]![argv[1]!.indexOf('-derivedDataPath') + 1]).toBe(derived)
  })

  it('reports a failing build with its command and log tail, and a missing artifact', async () => {
    const repo = tempRepo(ANDROID)
    const failed = await createMobileBuilder({ runner: fakeRunner(repo, null, 1), android: () => SDK })(repo, ['android'], () => {})
    expect(failed).toMatchObject({ outcome: 'failed', command: './gradlew :app:assembleDebug', tail: expect.stringContaining('cannot be found') })
    const empty = await createMobileBuilder({ runner: fakeRunner(repo, null, 0), android: () => SDK })(repo, ['android'], () => {})
    expect(empty).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('no .apk') })
  })

  it('[spec:android-signing-diagnosis/missing-signing-file] explains a keystore Gradle did not find with the project\'s own file and keys', async () => {
    const script = 'plugins { id("com.android.application") }\nandroid { signingConfigs { getByName("debug") {\n storeFile = file(read("signing.store.file", "${rootDir}/keystore.properties"))\n storePassword = read("signing.store.password", "${rootDir}/keystore.properties")\n} } }\n'
    const repo = tempRepo({ 'settings.gradle.kts': '', 'app/build.gradle.kts': script, 'README.md': 'Signing: ask for keystore.properties\n' })
    const gradleError = `gradle: Execution failed for task ':app:validateSigningDebug'.\ngradle: Keystore file '${repo}/app/app' not found for signing config 'debug'.`
    const runner: StepRunner = { run: async () => ({ code: 1, tail: 'BUILD FAILED', errors: gradleError.split('\n') }) }
    const failed = await createMobileBuilder({ runner, android: () => SDK })(repo, ['android'], () => {})
    expect(failed).toMatchObject({
      outcome: 'failed',
      detail: expect.stringMatching(/Keystore file 'app\/app' not found.*The "debug" signing config reads signing\.store\.file and signing\.store\.password from keystore\.properties, which is not in this working copy.*README\.md \(line 1\) says where to get it\.$/),
      signing: { config: 'debug', file: 'keystore.properties', exists: false, temporary: true, keys: [{ role: 'storeFile', name: 'signing.store.file' }, { role: 'storePassword', name: 'signing.store.password' }] },
    })
    // A script that names no file keeps the general explanation, and nothing is offered.
    const plain = tempRepo(ANDROID)
    const general = await createMobileBuilder({ runner, android: () => SDK })(plain, ['android'], () => {})
    expect(general).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('reads its keystore path from something this build did not get') })
    expect((general as { signing?: unknown }).signing).toBeUndefined()
  })

  it('[spec:android-signing-diagnosis/temporary-signing-key] signs with a keystore outside the repository only when the run chose it', async () => {
    const repo = tempRepo(ANDROID)
    const buildRoot = tempRepo({})
    const argv: string[][] = []
    const lines: string[] = []
    const runner: StepRunner = { run: async (step) => {
      argv.push([...step])
      if (step.includes('-genkeypair')) fs.writeFileSync(step[step.indexOf('-keystore') + 1]!, 'key')
      else { fs.mkdirSync(path.join(repo, 'app/build/outputs/apk/debug'), { recursive: true }); fs.writeFileSync(path.join(repo, 'app/build/outputs/apk/debug/app-debug.apk'), '') }
      return { code: 0, tail: '' }
    } }
    const builder = createMobileBuilder({ runner, android: () => SDK, buildRoot })
    expect(await builder(repo, ['android'], () => {})).not.toHaveProperty('temporarySigning')
    expect(argv).toEqual([['./gradlew', ':app:assembleDebug']])
    const signed = await builder(repo, ['android'], (line) => lines.push(line), undefined, { temporarySigning: true })
    const init = path.join(buildRoot, 'android-temporary-signing', 'init.gradle')
    expect(signed).toMatchObject({ outcome: 'built', temporarySigning: true })
    expect(argv[1]).toEqual(expect.arrayContaining(['-genkeypair', '-keystore', path.join(buildRoot, 'android-temporary-signing', 'debug.keystore')]))
    expect(argv[2]).toEqual(['./gradlew', '-I', init, ':app:assembleDebug'])
    expect(fs.readFileSync(init, 'utf8')).toContain(path.join(buildRoot, 'android-temporary-signing', 'debug.keystore'))
    expect(lines.some((line) => /temporary key of Specrails/.test(line))).toBe(true)
    // Nothing of it in the working copy, and the key is made once.
    expect(fs.readdirSync(repo).sort()).toEqual(['app', 'settings.gradle.kts'])
    await builder(repo, ['android'], () => {}, undefined, { temporarySigning: true })
    expect(argv.filter((step) => step.includes('-genkeypair'))).toHaveLength(1)
    // No keytool: the run says so instead of building unsigned.
    const noJdk = createMobileBuilder({ runner: { run: async () => ({ code: 127, tail: 'keytool: command not found' }) }, android: () => SDK, buildRoot: tempRepo({}) })
    expect(await noJdk(repo, ['android'], () => {}, undefined, { temporarySigning: true })).toMatchObject({ outcome: 'failed', detail: expect.stringMatching(/temporary signing key could not be made.*command not found/) })
  })

  it('gives a Gradle build the SDK and JDK a worktree lacks, and stops early without an SDK', async () => {
    vi.stubEnv('ANDROID_HOME', ''); vi.stubEnv('ANDROID_SDK_ROOT', ''); vi.stubEnv('JAVA_HOME', '')
    try {
      const repo = tempRepo(ANDROID)
      const envs: Array<Record<string, string> | undefined> = []
      const runner: StepRunner = { run: async (step, _cwd, _line, _timeout, env) => { envs.push(env); fs.mkdirSync(path.join(repo, 'app/build/outputs/apk/debug'), { recursive: true }); fs.writeFileSync(path.join(repo, 'app/build/outputs/apk/debug/app-debug.apk'), ''); return { code: 0, tail: '' } } }
      const built = await createMobileBuilder({ runner, android: () => ({ sdk: '/sdk', jdk: '/jdk' }) })(repo, ['android'], () => {})
      expect(built).toMatchObject({ outcome: 'built', artifacts: [{ platform: 'android', path: expect.stringContaining('app-debug.apk') }] })
      expect(envs).toEqual([{ ANDROID_HOME: '/sdk', JAVA_HOME: '/jdk' }])
      const missing = await createMobileBuilder({ runner, android: () => ({ sdk: null, jdk: '/jdk' }) })(repo, ['android'], () => {})
      expect(missing).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('No Android SDK') })
    } finally { vi.unstubAllEnvs() }
  })

  it('says there is nothing to build for a platform the project does not have, and asks to share an unlisted scheme', async () => {
    expect(await createMobileBuilder({ runner: fakeRunner(tempRepo(IOS), null) })(tempRepo(IOS), ['android'], () => {})).toMatchObject({ outcome: 'none' })
    expect(await createMobileBuilder({ runner: fakeRunner(tempRepo(IOS), null), schemes: async () => [] })(tempRepo(IOS), ['ios'], () => {})).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('Shared') })
  })
})

describe('mobile test host tasks', () => {
  const invocation = (runId: string) => ({ projectId: 'p', runId, interruptId: 'i', request: { task: '', input: {}, outcomes: [], effect: 'read' as const, candidate: { hash: null, verified: false } }, signal: new AbortController().signal, log: () => {} })

  function setup(build: ReturnType<typeof vi.fn>, deliver: ReturnType<typeof vi.fn>) {
    const db = initDb(':memory:')
    const store = createMobileRunsStore(db)
    store.create({ runId: 'r1', projectId: 'p', platforms: ['ios', 'android'], targetPath: '/w', targetKind: 'review', deliveryId: 'd1', conversationId: 'c1' })
    const finished: string[] = []
    const handlers = createMobileTestHandlers({ store, build, deliver, onFinished: (runId) => finished.push(runId) })
    return { store, handlers, finished }
  }

  it('builds, then launches each platform and records the devices for the card', async () => {
    const build = vi.fn(async () => ({ outcome: 'built', artifacts: [{ platform: 'ios', path: '/w/Shop.app' }, { platform: 'android', path: '/w/app-debug.apk' }] }))
    const deliver = vi.fn(async ({ platform }: { platform: string }) => ({ outcome: 'launched', device: { id: platform, name: platform === 'ios' ? 'iPhone 17' : 'tapflow-phone', platform }, buildId: 1, sessionId: 's', watchUrl: null }))
    const { store, handlers, finished } = setup(build, deliver)
    expect(await handlers['mobile.build'](invocation('r1'))).toEqual({ outcome: 'built', output: { artifacts: [{ platform: 'ios', file: 'Shop.app' }, { platform: 'android', file: 'app-debug.apk' }] } })
    expect(build).toHaveBeenCalledWith('/w', ['ios', 'android'], expect.any(Function), expect.any(Function), {})
    const delivered = await handlers['tapflow.deliver'](invocation('r1'))
    expect(delivered).toMatchObject({ outcome: 'launched', output: { summary: 'iOS on iPhone 17, Android on tapflow-phone' } })
    expect(store.get('r1')).toMatchObject({ state: 'launched' })
    expect(finished).toEqual(['r1'])
  })

  it('ends the run on a build failure with its detail, and on Tapflow being off as unavailable', async () => {
    const failing = setup(vi.fn(async () => ({ outcome: 'failed', detail: 'xcodebuild exited with 65', command: 'xcodebuild …', tail: 'error' })), vi.fn())
    expect(await failing.handlers['mobile.build'](invocation('r1'))).toMatchObject({ outcome: 'error', output: { detail: 'xcodebuild exited with 65', command: 'xcodebuild …' } })
    expect(failing.store.get('r1')).toMatchObject({ state: 'failed', result: { detail: 'xcodebuild exited with 65' } })
    const off = setup(vi.fn(async () => ({ outcome: 'built', artifacts: [{ platform: 'ios', path: '/w/Shop.app' }] })), vi.fn(async () => ({ outcome: 'unavailable', detail: 'Tapflow is off.' })))
    await off.handlers['mobile.build'](invocation('r1'))
    expect(await off.handlers['tapflow.deliver'](invocation('r1'))).toMatchObject({ outcome: 'unavailable', output: { detail: 'iOS: Tapflow is off.' } })
  })

  it('[spec:android-signing-diagnosis/temporary-signing-key] builds with the temporary key only for a run that chose it, and the summary says so', async () => {
    const build = vi.fn(async (..._args: unknown[]) => ({ outcome: 'built', artifacts: [{ platform: 'android', path: '/w/app-debug.apk' }], temporarySigning: true }))
    const deliver = vi.fn(async () => ({ outcome: 'launched', device: { id: 'a', name: 'tapflow-phone', platform: 'android' }, buildId: 1, sessionId: 's', watchUrl: null }))
    const { store, handlers } = setup(build, deliver)
    store.create({ runId: 'r2', projectId: 'p', platforms: ['android'], targetPath: '/w', targetKind: 'checkout', deliveryId: null, conversationId: null, options: { temporarySigning: true } })
    expect(store.get('r2')!.options).toEqual({ temporarySigning: true })
    expect(store.get('r1')!.options).toEqual({})
    await handlers['mobile.build'](invocation('r2'))
    expect(build.mock.calls[0]![4]).toEqual({ temporarySigning: true })
    expect(await handlers['tapflow.deliver'](invocation('r2'))).toMatchObject({ outcome: 'launched', output: { summary: 'Android on tapflow-phone (temporary signing key)' } })
    expect(store.get('r2')!.result).toMatchObject({ temporarySigning: true })
  })

  it('[spec:android-signing-diagnosis/missing-signing-file] records what the project reads for its signing on that failure', async () => {
    const signing = { config: 'debug', file: 'keystore.properties', exists: false, keys: [{ role: 'storeFile', name: 'signing.store.file' }], readsEnv: true, doc: { file: 'README.md', line: 3 }, keystoreMissing: false, temporary: true }
    const { store, handlers } = setup(vi.fn(async () => ({ outcome: 'failed', detail: 'gradlew failed: keystore', signing })), vi.fn())
    await handlers['mobile.build'](invocation('r1'))
    expect(store.get('r1')!.result).toMatchObject({ detail: 'gradlew failed: keystore', signing })
  })

  it('refuses a run that was not started from the offer', async () => {
    const { handlers } = setup(vi.fn(), vi.fn())
    expect(await handlers['mobile.build'](invocation('unknown'))).toMatchObject({ outcome: 'error' })
    expect(await handlers['tapflow.deliver'](invocation('unknown'))).toMatchObject({ outcome: 'error' })
  })
})
