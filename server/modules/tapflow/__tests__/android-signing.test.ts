import { describe, expect, it } from 'vitest'
import { propertiesLine, propertiesValue, readSigningSetup, signingFailure, signingMessage, temporarySigningInitScript } from '../android-signing'
import type { ProjectFiles } from '../mobile-project'

function repo(tree: Record<string, string>): ProjectFiles {
  const paths = Object.keys(tree)
  return {
    exists: (path) => paths.some((file) => file === path || file.startsWith(path + '/')),
    list: (dir) => [...new Set(paths.filter((file) => dir === '' || file.startsWith(dir + '/')).map((file) => (dir === '' ? file : file.slice(dir.length + 1)).split('/')[0]!))],
    read: (path) => tree[path] ?? null,
  }
}

// The shape of a real project: a helper that reads the environment, else a git-ignored properties file.
const KTS = `android {
    signingConfigs {
        getByName("debug") {
            // "ignored.properties" in a comment { is not the file
            storeFile = file(readSecret("signing.store.file", "\${project.rootDir.absolutePath}/keystore.properties"))
            storePassword = readSecret("signing.store.password", "\${project.rootProject.rootDir.absolutePath}/keystore.properties")
            keyAlias = readSecret("signing.key.alias", "\${project.rootProject.rootDir.absolutePath}/keystore.properties")
            keyPassword = readSecret(
                "signing.key.password", "\${project.rootProject.rootDir.absolutePath}/keystore.properties")
        }
        create("release") {
            storeFile = file(readSecret("release.store.path", "\${project.rootDir.absolutePath}/release.properties"))
        }
    }
}
private fun readSecret(propertyKey: String, propertiesPath: String): String = System.getenv(propertyKey) ?: "./"
`

describe('[spec:android-signing-diagnosis/missing-signing-file] what a build script reads for a signing config', () => {
  it('names the file, where it goes, the keys by role and the README line', () => {
    const files = repo({ 'app/build.gradle.kts': KTS, 'README.md': '# Shop\n\nAsk the team for `keystore.properties`.\n' })
    const setup = readSigningSetup(files, '', 'app', 'debug')
    expect(setup).toEqual({
      config: 'debug', file: 'keystore.properties', exists: false, readsEnv: true, keystoreMissing: false, doc: { file: 'README.md', line: 3 },
      keys: [{ role: 'storeFile', name: 'signing.store.file' }, { role: 'storePassword', name: 'signing.store.password' }, { role: 'keyAlias', name: 'signing.key.alias' }, { role: 'keyPassword', name: 'signing.key.password' }],
    })
    expect(signingMessage(setup!)).toBe(' The "debug" signing config reads signing.store.file, signing.store.password, signing.key.alias and signing.key.password from keystore.properties, which is not in this working copy (git does not track it, so a new clone lacks it). Add keystore.properties with those keys. Environment variables of the same names work too. README.md (line 3) says where to get it.')
    // Each config has its own file and keys.
    expect(readSigningSetup(files, '', 'app', 'release')).toMatchObject({ file: 'release.properties', keys: [{ role: 'storeFile', name: 'release.store.path' }], doc: null })
    expect(readSigningSetup(files, '', 'app', 'staging')).toBeNull()
  })

  it('reads a Groovy script, a file beside the module, and a nested Gradle project', () => {
    const groovy = `android {\n  signingConfigs {\n    debug {\n      def props = new Properties()\n      props.load(new FileInputStream(file('signing.properties')))\n      storeFile file(props['STORE_FILE'])\n      storePassword props['STORE_PASSWORD']\n    }\n  }\n}\n`
    expect(readSigningSetup(repo({ 'android/app/build.gradle': groovy }), 'android', 'app', 'debug')).toEqual({
      config: 'debug', file: 'android/app/signing.properties', exists: false, readsEnv: false, keystoreMissing: false, doc: null,
      keys: [{ role: 'storeFile', name: 'STORE_FILE' }, { role: 'storePassword', name: 'STORE_PASSWORD' }],
    })
    expect(signingMessage(readSigningSetup(repo({ 'android/app/build.gradle': groovy }), 'android', 'app', 'debug')!)).not.toMatch(/Environment variables/)
  })

  it('says that the keystore is missing when the file is there, without the path', () => {
    const present = (properties: string, more: Record<string, string> = {}) => readSigningSetup(repo({ 'app/build.gradle.kts': KTS, 'keystore.properties': properties, ...more }), '', 'app', 'debug')!
    expect(present('signing.store.file=keys/debug.keystore\nsigning.store.password=secret-value\n')).toMatchObject({ exists: true, keystoreMissing: true })
    expect(present('signing.store.file=keys/debug.keystore\n', { 'keys/debug.keystore': 'x' })).toMatchObject({ exists: true, keystoreMissing: false })
    expect(present('signing.store.password=secret-value\n')).toMatchObject({ keystoreMissing: true })
    // An absolute path is outside the working copy: not judged here.
    expect(present('signing.store.file=/Users/me/keys/debug.keystore\n')).toMatchObject({ keystoreMissing: false })
    const message = signingMessage(present('signing.store.file=keys/debug.keystore\nsigning.store.password=secret-value\n'))
    expect(message).toBe(' The "debug" signing config reads its keystore path from keystore.properties (signing.store.file), and that path is empty or not a keystore on this Mac. Put the keystore there, or correct the path in keystore.properties.')
    expect(message).not.toMatch(/secret-value|keys\/debug/)
  })

  it('finds nothing in a script without a properties file, and reads Gradle\'s error', () => {
    expect(readSigningSetup(repo({ 'app/build.gradle.kts': 'android { signingConfigs { getByName("debug") { storeFile = file("debug.keystore") } } }' }), '', 'app', 'debug')).toBeNull()
    expect(readSigningSetup(repo({ 'app/build.gradle.kts': 'android { signingConfigs { getByName("debug") { storeFile = file("x.properties"' }), '', 'app', 'debug')).toBeNull()
    expect(readSigningSetup(repo({}), '', 'app', 'debug')).toBeNull()
    expect(signingFailure(["gradle: Keystore file '/w/app/app' not found for signing config 'debug'."])).toEqual({ config: 'debug' })
    expect(signingFailure(['error: something else'])).toBeNull()
  })
})

describe('signing files and the temporary key', () => {
  it('[spec:android-signing-diagnosis/guided-signing-setup] writes values a properties file reads back as they were', () => {
    for (const value of ['plain', ' leading space', 'a=b:c', 'back\\slash', '#hash', 'tab\there', 'ünï']) {
      expect(propertiesValue(propertiesLine('signing.store.password', value), 'signing.store.password')).toBe(value)
    }
    expect(propertiesLine('a key', 'v')).toBe('a\\ key=v')
    expect(propertiesValue('# c\n! c\n\nother = 1\nsigning.key.alias : name\n', 'signing.key.alias')).toBe('name')
    expect(propertiesValue('a=1', 'b')).toBeNull()
  })

  it('[spec:android-signing-diagnosis/temporary-signing-key] signs debug builds through the plugin\'s finalizeDsl, paths quoted', () => {
    const script = temporarySigningInitScript("/b/it's/debug.keystore", 'androiddebugkey', 'android')
    expect(script).toContain("project.plugins.withId('com.android.application')")
    expect(script).toContain("getByName('androidComponents').finalizeDsl")
    expect(script).toContain("debug.storeFile = new File('/b/it\\'s/debug.keystore')")
    expect(script).not.toMatch(/release/)
  })
})
