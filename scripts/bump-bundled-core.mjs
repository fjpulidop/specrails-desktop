// Moves every pin of the Core that Desktop bundles to one published version, in a
// single step, so a release never ships an older Core than the code it releases
// needs (3.8.0 nearly did). The pins:
//   - scripts/assemble-bundled-core.lock.json: the vendored npm lockfile the
//     release installs with `npm ci` (version, tarball and integrity);
//   - .github/workflows/desktop-release.yml: CORE_BUNDLE_VERSION;
//   - .github/workflows/ci.yml and mcp-eval.yml: the paired Core checkout, pinned
//     to that version's release commit (before a release it may name a staging one);
//   - docs/internals/core-runtime-updates.md: the documented pins.
// When the new version keeps the locked version's dependencies, node/npm engines and bin,
// only the specrails-core entry of the lock changes (a small, reviewable diff).
// Otherwise the script stops: regenerate the whole lock deliberately (see the
// comment in scripts/assemble-bundled-core.mjs) and run it again.
//
// Usage: node scripts/bump-bundled-core.mjs <version> [--sha <release commit>] [--dry-run]
// Without --sha the release commit is read from the v<version> tag on GitHub.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE = 'specrails-core'
const CORE_REPOSITORY = 'https://github.com/fjpulidop/specrails-core'
const VERSION = /^\d+\.\d+\.\d+$/
const SHA = /^[0-9a-f]{40}$/
export const FILES = {
  lock: 'scripts/assemble-bundled-core.lock.json',
  release: '.github/workflows/desktop-release.yml',
  ci: '.github/workflows/ci.yml',
  mcpEval: '.github/workflows/mcp-eval.yml',
  docs: 'docs/internals/core-runtime-updates.md',
}

/** The engines npm enforces; others (such as the Desktop level a Core needs) leave the lock as it is. */
function installEngines(engines) {
  return { node: engines?.node ?? null, npm: engines?.npm ?? null }
}

/** The fields of a published version that decide whether the rest of the lock still holds. */
function shape(meta) {
  return JSON.stringify([meta.dependencies ?? {}, meta.optionalDependencies ?? {}, meta.peerDependencies ?? {}, installEngines(meta.engines), meta.bin ?? {}])
}

/**
 * The lockfile text with specrails-core moved from `current` (its registry
 * metadata) to `next`. Throws when the dependency shape changed.
 */
export function bumpLock(text, current, next) {
  const lock = JSON.parse(text)
  const root = lock.packages?.['']?.dependencies
  const entry = lock.packages?.[`node_modules/${PACKAGE}`]
  if (!root?.[PACKAGE] || !entry) throw new Error(`${FILES.lock} does not lock ${PACKAGE}`)
  if (entry.version !== current.version) throw new Error(`${FILES.lock} locks ${PACKAGE} ${entry.version}, not ${current.version}`)
  if (shape(current) !== shape(next)) {
    throw new Error(`${PACKAGE} ${next.version} changes its dependencies, engines or bin: regenerate the whole lock deliberately, then run this again`)
  }
  if (!next.dist?.integrity || !next.dist?.tarball) throw new Error(`${PACKAGE} ${next.version} has no tarball or integrity on the registry`)
  root[PACKAGE] = next.version
  entry.version = next.version
  entry.resolved = next.dist.tarball
  entry.integrity = next.dist.integrity
  if (next.engines) entry.engines = next.engines
  return `${JSON.stringify(lock, null, 2)}\n`
}

/** Replaces exactly one match, or explains which pin it could not find. */
function replaceOnce(text, pattern, replacement, what) {
  const matches = text.match(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`)) ?? []
  if (matches.length !== 1) throw new Error(`Expected exactly one ${what}, found ${matches.length}`)
  return text.replace(pattern, replacement)
}

export function bumpRelease(text, version) {
  return replaceOnce(text, /CORE_BUNDLE_VERSION: "\d+\.\d+\.\d+"/, `CORE_BUNDLE_VERSION: "${version}"`, `CORE_BUNDLE_VERSION in ${FILES.release}`)
}

export function bumpCi(text, version, sha, file = FILES.ci) {
  return replaceOnce(text, /ref: [0-9a-f]{40}( *)# Core \d+\.\d+\.\d+ (?:release|staging) commit/, (_match, spaces) => `ref: ${sha}${spaces}# Core ${version} release commit`, `paired Core ref in ${file}`)
}

export function bumpDocs(text, version, sha) {
  const pinned = replaceOnce(text, /pins Core \d+\.\d+\.\d+ in/, `pins Core ${version} in`, `release pin in ${FILES.docs}`)
  const paired = replaceOnce(pinned, /immutable Core \d+\.\d+\.\d+ (?:release|staging) commit(\r?\n)`[0-9a-f]{40}`/, (_match, eol) => `immutable Core ${version} release commit${eol}\`${sha}\``, `paired commit in ${FILES.docs}`)
  // The page names the tag only while the paired commit is a release, so it may be absent.
  return paired.replace(/the commit tagged `v\d+\.\d+\.\d+`/, `the commit tagged \`v${version}\``)
}

async function registry(version) {
  const response = await fetch(`https://registry.npmjs.org/${PACKAGE}/${version}`, { signal: AbortSignal.timeout(30_000) })
  if (response.status === 404) throw new Error(`${PACKAGE} ${version} is not published on npm (yet)`)
  if (!response.ok) throw new Error(`npm registry: HTTP ${response.status}`)
  return response.json()
}

function releaseCommit(version) {
  const out = execFileSync('git', ['ls-remote', CORE_REPOSITORY, `refs/tags/v${version}^{}`, `refs/tags/v${version}`], { encoding: 'utf8' })
  const lines = out.trim().split('\n').filter(Boolean)
  const peeled = lines.find((line) => line.endsWith('^{}')) ?? lines[0]
  const sha = peeled?.split('\t')[0]
  if (!sha || !SHA.test(sha)) throw new Error(`No v${version} tag on ${CORE_REPOSITORY}`)
  return sha
}

async function main(argv) {
  const version = argv.filter((arg, index) => !arg.startsWith('--') && argv[index - 1] !== '--sha')[0]
  const shaIndex = argv.indexOf('--sha')
  const dryRun = argv.includes('--dry-run')
  if (!version || !VERSION.test(version)) throw new Error('Usage: node scripts/bump-bundled-core.mjs <version> [--sha <release commit>] [--dry-run]')
  const sha = shaIndex === -1 ? releaseCommit(version) : argv[shaIndex + 1]
  if (!SHA.test(sha ?? '')) throw new Error('--sha must be a full 40-character commit')
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')
  const lockText = read(FILES.lock)
  const current = JSON.parse(lockText).packages?.[`node_modules/${PACKAGE}`]?.version
  if (!current) throw new Error(`${FILES.lock} does not lock ${PACKAGE}`)
  const next = { [FILES.lock]: bumpLock(lockText, await registry(current), await registry(version)) }
  next[FILES.release] = bumpRelease(read(FILES.release), version)
  next[FILES.ci] = bumpCi(read(FILES.ci), version, sha)
  next[FILES.mcpEval] = bumpCi(read(FILES.mcpEval), version, sha, FILES.mcpEval)
  next[FILES.docs] = bumpDocs(read(FILES.docs), version, sha)
  for (const [file, text] of Object.entries(next)) {
    if (!dryRun) fs.writeFileSync(path.join(ROOT, file), text)
  }
  console.log(`${dryRun ? 'Would move' : 'Moved'} the bundled Core from ${current} to ${version} (release commit ${sha.slice(0, 8)}) in ${Object.keys(next).join(', ')}.`)
  if (!dryRun) console.log(`Check it: node scripts/assemble-bundled-core.mjs ${version} --dest <tmp dir>`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1 })
}
