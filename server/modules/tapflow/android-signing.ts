/**
 * What an Android project's build script says about a signing config, the pure part (OpenSpec change
 * `explain-missing-android-signing-file`): the properties file it reads, the keys, and where the project
 * documents it. A build stopped on "Keystore file '…' not found" is then explained in the project's own terms,
 * and a person can fill that file from Specrails (or run with a temporary key).
 *
 * Build scripts are code, read here with patterns: what is not found is null, and the general explanation stays.
 * No value of a properties file ever leaves this module, only whether the keystore it names exists.
 */
import type { ProjectFiles } from './mobile-project'

export type SigningRole = 'storeFile' | 'storePassword' | 'keyAlias' | 'keyPassword'
export const SIGNING_ROLES: readonly SigningRole[] = ['storeFile', 'storePassword', 'keyAlias', 'keyPassword']

export interface AndroidSigningSetup {
  /** The signing config that failed (`debug`). */
  config: string
  /** The properties file the script reads, relative to the working copy. */
  file: string
  exists: boolean
  /** The key the script reads for each role it sets from that file. */
  keys: Array<{ role: SigningRole; name: string }>
  /** The script also reads the environment (`System.getenv`): the same names exported work too. */
  readsEnv: boolean
  /** Where the project explains the file (`README.md`, line 25). */
  doc: { file: string; line: number } | null
  /** The file exists and the keystore under its store key is not a file on this Mac. */
  keystoreMissing: boolean
}

const KEYSTORE_NOT_FOUND = /Keystore file '([^']*)' not found for signing config '([^']+)'/

/** The signing config Gradle could not find a keystore for, from the build's error lines; null for another failure. */
export function signingFailure(lines: readonly string[]): { config: string } | null {
  for (const line of lines) {
    const match = KEYSTORE_NOT_FOUND.exec(line)
    if (match) return { config: match[2]! }
  }
  return null
}

const join = (...parts: string[]) => parts.filter(Boolean).join('/')

/** The text between the brace that follows `from` and its match (strings and comments skipped); null when unbalanced. */
function block(text: string, from: number): string | null {
  const open = text.indexOf('{', from)
  if (open < 0) return null
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const char = text[i]!
    if (char === '"' || char === "'") {
      for (i++; i < text.length && text[i] !== char; i++) if (text[i] === '\\') i++
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
    } else if (char === '{') depth++
    else if (char === '}' && --depth === 0) return text.slice(open + 1, i)
  }
  return null
}

/** The body of one signing config (`getByName("debug") {`, `create("debug") {`, `debug {`) inside `signingConfigs {`. */
function signingConfigBlock(script: string, config: string): string | null {
  const configs = /\bsigningConfigs\s*\{/.exec(script)
  if (!configs) return null
  const all = block(script, configs.index)
  if (all === null) return null
  const name = config.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const start = new RegExp(`(?:\\b(?:getByName|create|named|register|maybeCreate)\\s*\\(\\s*["']${name}["']\\s*\\)|(?:^|[\\s;{])${name})\\s*\\{`, 'm').exec(all)
  return start ? block(all, start.index) : null
}

const LITERAL = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g
const KEY_SHAPE = /^[A-Za-z][A-Za-z0-9]*(?:[._-][A-Za-z0-9]+)+$/
const ASSIGNMENT = /\b(storeFile|storePassword|keyAlias|keyPassword)\b/

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', f: '\f' }
const unescape = (text: string) => text.replace(/\\(.)/g, (_all, char: string) => ESCAPES[char] ?? char)

/** A `.properties` file is escaped with backslashes; a value keeps its leading spaces only when escaped. */
export function propertiesValue(text: string, key: string): string | null {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s+/, '')
    if (!line || line.startsWith('#') || line.startsWith('!')) continue
    const match = /^((?:\\.|[^\\=:\s])+)\s*(?:[=:]\s*|\s+)(.*)$/.exec(line)
    if (match && unescape(match[1]!) === key) return unescape(match[2]!)
  }
  return null
}

/** One `key=value` line of a `.properties` file (backslash, line breaks, and what would read as a separator escaped). */
export function propertiesLine(key: string, value: string): string {
  const escape = (text: string, isKey: boolean) => text
    .replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')
    .replace(isKey ? /[ =:#!]/g : /^[ #!]/, (char) => `\\${char}`)
  return `${escape(key, true)}=${escape(value, false)}`
}

/**
 * The signing setup of `config` in the Gradle project at `appRoot` (its application module `module`), or null
 * when its build script names no properties file for it.
 */
export function readSigningSetup(files: ProjectFiles, appRoot: string, module: string, config: string): AndroidSigningSetup | null {
  const scripts = [join(appRoot, module, 'build.gradle.kts'), join(appRoot, module, 'build.gradle'), join(appRoot, 'build.gradle.kts'), join(appRoot, 'build.gradle')]
    .map((path) => ({ path, text: files.read(path) })).filter((script): script is { path: string; text: string } => script.text !== null)
  for (const script of scripts) {
    const body = signingConfigBlock(script.text, config)
    if (body === null) continue
    let fileLiteral: string | null = null
    const keys: AndroidSigningSetup['keys'] = []
    // An assignment can span lines: each line belongs to the last role named before it.
    let role: SigningRole | null = null
    for (const raw of body.split('\n')) {
      // A comment is not configuration (`// see "other.properties"`); `://` inside a string is kept.
      const line = raw.replace(/(^|\s)\/\/.*$/, '$1')
      const named = ASSIGNMENT.exec(line)
      if (named) role = named[1] as SigningRole
      for (const match of line.matchAll(LITERAL)) {
        const literal = match[1] ?? match[2] ?? ''
        if (/\.properties$/.test(literal)) fileLiteral ??= literal
        else if (role && KEY_SHAPE.test(literal) && !/\.(keystore|jks|p12)$/i.test(literal) && !keys.some((key) => key.role === role)) keys.push({ role, name: literal })
      }
    }
    if (!fileLiteral) continue
    const name = fileLiteral.split('/').pop()!
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.properties$/.test(name)) continue
    // `rootDir` / `rootProject`: beside the root build script; else beside the module's.
    const inModule = script.path.startsWith(join(appRoot, module) + '/') && !/root(Dir|Project)/.test(fileLiteral)
    const candidates = inModule ? [join(appRoot, module, name), join(appRoot, name)] : [join(appRoot, name), join(appRoot, module, name)]
    const present = candidates.find((candidate) => files.exists(candidate))
    const file = present ?? candidates[0]!
    let keystoreMissing = false
    const storeKey = keys.find((key) => key.role === 'storeFile')?.name
    if (present && storeKey) {
      const value = propertiesValue(files.read(present) ?? '', storeKey)
      if (value !== null) {
        const base = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
        // An absolute path cannot be seen through the working copy: only a relative one is checked here.
        keystoreMissing = !value.trim() || (!value.startsWith('/') && !value.startsWith('~') && ![join(base, value), join(appRoot, module, value), join(appRoot, value)].some((candidate) => files.exists(candidate.replace(/(^|\/)\.\//g, '$1'))))
      } else keystoreMissing = true
    }
    let doc: AndroidSigningSetup['doc'] = null
    for (const candidate of [join(appRoot, 'README.md'), 'README.md', join(appRoot, 'CONTRIBUTING.md'), 'CONTRIBUTING.md', join(appRoot, 'docs/README.md')]) {
      const text = files.read(candidate)
      const index = text ? text.split('\n').findIndex((line) => line.includes(name)) : -1
      if (index >= 0) { doc = { file: candidate, line: index + 1 }; break }
    }
    return { config, file, exists: Boolean(present), keys: SIGNING_ROLES.flatMap((wanted) => keys.filter((key) => key.role === wanted)), readsEnv: scripts.some((each) => /System\.getenv\s*\(/.test(each.text)), doc, keystoreMissing }
  }
  return null
}

const list = (names: readonly string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/** The failure in the project's terms: which file, where, which keys, and where the project says how to get it. */
export function signingMessage(setup: AndroidSigningSetup): string {
  const keys = setup.keys.map((key) => key.name)
  const store = setup.keys.find((key) => key.role === 'storeFile')?.name
  const doc = setup.doc ? ` ${setup.doc.file} (line ${setup.doc.line}) says where to get it.` : ''
  if (setup.exists) {
    return ` The "${setup.config}" signing config reads its keystore path from ${setup.file}${store ? ` (${store})` : ''}, and ${setup.keystoreMissing ? 'that path is empty or not a keystore on this Mac' : 'the keystore at that path was not found'}. Put the keystore there, or correct the path in ${setup.file}.${doc}`
  }
  const env = setup.readsEnv && keys.length ? ' Environment variables of the same names work too.' : ''
  return ` The "${setup.config}" signing config reads ${keys.length ? list(keys) : 'its keystore'} from ${setup.file}, which is not in this working copy (git does not track it, so a new clone lacks it). Add ${setup.file}${keys.length ? ` with ${keys.length === 1 ? 'that key' : 'those keys'}` : ''}.${env}${doc}`
}

/** A Gradle init script that signs every debug build with one keystore (the Android Gradle Plugin's `finalizeDsl`). */
export function temporarySigningInitScript(keystore: string, alias: string, password: string): string {
  const quote = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  return `// Specrails: the debug build of this run is signed with a temporary key (the person chose it).
allprojects { project ->
  project.plugins.withId('com.android.application') {
    project.extensions.getByName('androidComponents').finalizeDsl { android ->
      def debug = android.signingConfigs.findByName('debug') ?: android.signingConfigs.create('debug')
      debug.storeFile = new File(${quote(keystore)})
      debug.storePassword = ${quote(password)}
      debug.keyAlias = ${quote(alias)}
      debug.keyPassword = ${quote(password)}
    }
  }
}
`
}
