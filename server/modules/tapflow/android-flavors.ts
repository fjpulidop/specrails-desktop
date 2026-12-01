/**
 * The product flavors an Android module's build script declares, the pure part (OpenSpec change
 * `build-one-android-variant-first`): the first build of an app assembles one variant instead of all of them.
 *
 * Build scripts are code, read here with patterns: what is not read plainly (several flavor dimensions, flavors
 * made in a loop or a convention plugin) is null, and the build assembles every variant as before.
 */
import type { ProjectFiles } from './mobile-project'

export interface AndroidFlavors {
  /** Every flavor the script declares, in its order. */
  flavors: string[]
  /** The one a first build assembles: the default one, else the first by name. */
  chosen: string
}

const join = (...parts: string[]) => parts.filter(Boolean).join('/')

/** The index of the brace that closes the one at `open` (strings and comments skipped); -1 when unbalanced. */
function closing(text: string, open: number): number {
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
    else if (char === '}' && --depth === 0) return i
  }
  return -1
}

const NOT_A_FLAVOR = new Set(['all', 'configureEach', 'each', 'forEach', 'whenObjectAdded', 'if', 'else', 'for', 'while', 'try'])
const DECLARED = /(?:\b(?:create|register|maybeCreate)\s*\(\s*["']([A-Za-z][A-Za-z0-9_]*)["']\s*\)|^([A-Za-z][A-Za-z0-9_]*))$/
const literals = (text: string) => [...text.matchAll(/["']([^"'\n]+)["']/g)].map((match) => match[1]!)

/** The flavors of one build script; null when it declares fewer than two, or more than one dimension. */
export function productFlavors(script: string): AndroidFlavors | null {
  const start = /\bproductFlavors\s*\{/.exec(script)
  if (!start) return null
  const open = script.indexOf('{', start.index)
  const end = closing(script, open)
  if (end < 0) return null
  const body = script.slice(open + 1, end)

  const found: Array<{ name: string; isDefault: boolean; dimension: string | null }> = []
  let statement = 0
  for (let i = 0; i < body.length; i++) {
    const char = body[i]!
    if (char === '\n' || char === ';') { statement = i + 1; continue }
    if (char === '"' || char === "'") {
      for (i++; i < body.length && body[i] !== char; i++) if (body[i] === '\\') i++
      continue
    }
    if (char === '/' && body[i + 1] === '/') { while (i < body.length && body[i] !== '\n') i++; statement = i + 1; continue }
    if (char === '/' && body[i + 1] === '*') { const stop = body.indexOf('*/', i + 2); i = stop < 0 ? body.length : stop + 1; continue }
    if (char !== '{') continue
    const close = closing(body, i)
    if (close < 0) return null
    const match = DECLARED.exec(body.slice(statement, i).trim())
    const name = match?.[1] ?? match?.[2]
    // A block that is not a plain declaration (a loop, `all { }`): the flavors are not all known.
    if (!name || NOT_A_FLAVOR.has(name)) return null
    const inner = body.slice(i + 1, close)
    found.push({
      name,
      isDefault: /\bisDefault\s*(?:=\s*true\b|\.set\(\s*true\s*\)|\s+true\b)/.test(inner),
      dimension: /\bdimension\s*(?:=\s*|\(\s*|\s+)["']([^"']+)["']/.exec(inner)?.[1] ?? null,
    })
    i = close
    statement = close + 1
  }
  if (found.length < 2 || new Set(found.map((flavor) => flavor.name)).size !== found.length) return null

  // One dimension only: with several, a variant names one flavor of each.
  const dimensions = new Set(found.map((flavor) => flavor.dimension).filter((dimension): dimension is string => dimension !== null))
  const outside = script.slice(0, start.index) + script.slice(end + 1)
  for (const line of outside.split('\n')) if (/\bflavorDimensions\b/.test(line.replace(/(^|\s)\/\/.*$/, '$1'))) for (const literal of literals(line)) dimensions.add(literal)
  if (dimensions.size > 1) return null

  // The first by name is the one `pickDebugApk` takes from a build of every variant (its folder sorts first).
  const byName = [...found].sort((a, b) => `${a.name}/`.localeCompare(`${b.name}/`))
  const chosen = (found.find((flavor) => flavor.isDefault) ?? byName[0]!).name
  return { flavors: found.map((flavor) => flavor.name), chosen }
}

/** The flavors of the application module `module` of the Gradle project at `appRoot`, or null. */
export function readProductFlavors(files: ProjectFiles, appRoot: string, module: string): AndroidFlavors | null {
  for (const path of [join(appRoot, module, 'build.gradle.kts'), join(appRoot, module, 'build.gradle')]) {
    const text = files.read(path)
    if (text !== null) return productFlavors(text)
  }
  return null
}

/** Which properties file a build passes to Gradle (the project's setting): the flavor's tracked one, a named one, or none. */
export type GradlePropertiesChoice = { mode: 'auto' } | { mode: 'none' } | { mode: 'file'; file: string }

/** Where a project keeps the configuration of a flavor by convention (`properties/store.properties`). */
export function flavorPropertiesFile(appRoot: string, flavor: string): string {
  return join(appRoot, 'properties', `${flavor}.properties`)
}

/** How many keys a `.properties` text defines (its values are never read here). */
export function propertiesKeyCount(text: string): number {
  let count = 0
  let continued = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s+/, '')
    const wasContinued = continued
    continued = /(^|[^\\])(\\\\)*\\$/.test(line)
    if (wasContinued || !line || line.startsWith('#') || line.startsWith('!')) continue
    count++
  }
  return count
}

/**
 * A Gradle init script that gives every project the keys of one properties file as project properties
 * (`findProperty`), unless the build already defines them (`-P`, `gradle.properties`). Gradle reads the file
 * itself: no value is copied here.
 */
export function gradlePropertiesInitScript(file: string): string {
  const quote = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  return `// Specrails: the keys of a properties file of this project, passed to the build as project properties.
allprojects { project ->
  def file = new File(${quote(file)})
  if (file.isFile()) {
    def props = new Properties()
    def input = new FileInputStream(file)
    try { props.load(input) } finally { input.close() }
    props.each { key, value -> if (!project.hasProperty(key as String)) project.ext.set(key as String, value) }
  }
}
`
}
