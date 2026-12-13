// Chooses the Core the Desktop installer should bundle: the newest published
// release this Desktop can run. That is the rule installed apps apply to their
// own automatic Core updates (fetchCompatibleRelease in
// server/core-update-manager.ts): a release version (no prerelease) of a supported
// major, not deprecated, whose declared Desktop level (package.json
// engines["specrails-desktop-level"], ">=N") this Desktop meets, up to npm `latest`.
// The level and the majors are read from server/core-package.ts, so the two never
// drift.
//
// Usage: node scripts/resolve-compatible-core.mjs [--github-output]
// Prints the chosen version. With --github-output it also writes `version`,
// `current` (the version the vendored lock bundles) and `newer` (true/false) to
// $GITHUB_OUTPUT for .github/workflows/core-bundle-follow.yml.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE = 'specrails-core'
const LEVEL_ENGINE = 'specrails-desktop-level'
const LOCK = 'scripts/assemble-bundled-core.lock.json'
const CORE_PACKAGE_SOURCE = 'server/core-package.ts'

export function readDesktopLevel(source) {
  const match = /export const DESKTOP_LEVEL = (\d+)\b/.exec(source)
  if (!match) throw new Error(`${CORE_PACKAGE_SOURCE} declares no DESKTOP_LEVEL`)
  return Number(match[1])
}

export function readSupportedMajors(source) {
  const match = /export const SUPPORTED_CORE_MAJORS[^=]*=\s*\[([\d,\s]+)\]/.exec(source)
  if (!match) throw new Error(`${CORE_PACKAGE_SOURCE} declares no SUPPORTED_CORE_MAJORS`)
  return match[1].split(',').map((part) => Number(part.trim())).filter(Number.isInteger)
}

const RELEASE = /^(\d+)\.(\d+)\.(\d+)$/

function compare(a, b) {
  const left = RELEASE.exec(a).slice(1).map(Number)
  const right = RELEASE.exec(b).slice(1).map(Number)
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] - right[index]
  return 0
}

/** The Desktop level a Core requires: 0 when it declares none, null when the value is not ">=N". */
export function coreLevel(engines) {
  if (!engines || typeof engines !== 'object') return 0
  const value = engines[LEVEL_ENGINE]
  if (value === undefined) return 0
  const match = typeof value === 'string' ? /^\s*>=\s*(\d+)\s*$/.exec(value) : null
  return match ? Number(match[1]) : null
}

/**
 * The newest compatible version in npm install metadata, and the newest version
 * up to `latest` that needs a newer Desktop (null when none is newer).
 */
export function chooseCompatibleCore(document, { level, majors }) {
  const latest = document?.['dist-tags']?.latest
  if (typeof latest !== 'string' || !RELEASE.test(latest)) throw new Error('npm registry metadata has no latest release')
  const versions = document.versions ?? {}
  const candidates = Object.keys(versions)
    .filter((version) => RELEASE.test(version) && majors.includes(Number(version.split('.')[0])) && compare(version, latest) <= 0)
    .filter((version) => !versions[version]?.deprecated)
    .sort((a, b) => compare(b, a))
  const fits = (version) => { const required = coreLevel(versions[version]?.engines); return required !== null && required <= level }
  const version = candidates.find(fits)
  if (!version) throw new Error('No published Core works with this Desktop')
  const blocked = candidates.find((candidate) => !fits(candidate))
  return { version, needsNewerDesktop: blocked && compare(blocked, version) > 0 ? blocked : null }
}

async function main(argv) {
  const source = fs.readFileSync(path.join(ROOT, CORE_PACKAGE_SOURCE), 'utf8')
  const response = await fetch(`https://registry.npmjs.org/${PACKAGE}`, {
    headers: { accept: 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8' },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`npm registry: HTTP ${response.status}`)
  const chosen = chooseCompatibleCore(await response.json(), { level: readDesktopLevel(source), majors: readSupportedMajors(source) })
  const current = JSON.parse(fs.readFileSync(path.join(ROOT, LOCK), 'utf8')).packages?.[`node_modules/${PACKAGE}`]?.version
  if (typeof current !== 'string' || !RELEASE.test(current)) throw new Error(`${LOCK} does not lock a ${PACKAGE} release`)
  const newer = compare(chosen.version, current) > 0
  console.log(chosen.version)
  if (chosen.needsNewerDesktop) console.error(`${PACKAGE} ${chosen.needsNewerDesktop} needs a newer Desktop level; the installer stays on ${chosen.version}.`)
  if (argv.includes('--github-output')) {
    if (!process.env.GITHUB_OUTPUT) throw new Error('--github-output needs GITHUB_OUTPUT')
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${chosen.version}\ncurrent=${current}\nnewer=${newer}\n`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1 })
}
