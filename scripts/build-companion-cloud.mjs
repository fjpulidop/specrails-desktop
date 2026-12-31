/**
 * Build the script with which Companion reads the projects through the cloud
 * (client/src/companion-cloud/), and leave it in a folder with its description:
 *
 *   npm run build:companion-cloud -- <folder>
 *
 * Companion keeps both files and serves them, so they say what they are:
 * companion-cloud.json has the commit they were built from and their hash.
 */
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const SCRIPT = 'companion-cloud.js', ABOUT = 'companion-cloud.json'

/** What a page has and the language does not. */
const PAGE = ['crypto', 'TextEncoder', 'TextDecoder', 'URL', 'URLSearchParams', 'AbortController', 'AbortSignal', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'structuredClone', 'atob', 'btoa', 'console']

/** Runs the script as Companion's page does, where nothing made out of a text can run, and answers which version of the contract it speaks. */
export function contractOf(code) {
  const page = vm.createContext(Object.fromEntries(PAGE.map(name => [name, globalThis[name]])), { codeGeneration: { strings: false, wasm: false } })
  // The whole error would show the whole script.
  try { vm.runInContext(code, page, { filename: SCRIPT }) } catch (error) { throw new Error(`${SCRIPT} cannot run in Companion's page: ${error.message}`) }
  const contract = vm.runInContext('typeof specrailsCloud === "object" && typeof specrailsCloud.open === "function" ? specrailsCloud.contract : null', page)
  if (!Number.isInteger(contract)) throw new Error(`${SCRIPT} does not leave specrailsCloud in the page`)
  return contract
}

/** Whatever it was built with, it is only that commit if nothing was changed since. */
export function commitOf(repository) {
  const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
  if (git('status', '--porcelain')) throw new Error('There are changes that are not in a commit: commit them first, so that the script can say what it was built from')
  return git('rev-parse', 'HEAD')
}

export function writeCompanionCloud({ code, commit, folder }) {
  const about = { contract: contractOf(code.toString('utf8')), desktopCommit: commit, sha256: createHash('sha256').update(code).digest('hex') }
  if (code.includes(root)) throw new Error(`${SCRIPT} names a folder of this computer`)
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, SCRIPT), code)
  fs.writeFileSync(path.join(folder, ABOUT), `${JSON.stringify(about, null, 2)}\n`)
  return about
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder] = process.argv.slice(2)
  if (!folder) throw new Error('Usage: npm run build:companion-cloud -- <folder>')
  const commit = commitOf(root), client = path.join(root, 'client'), output = path.join(client, 'dist-companion-cloud')
  try {
    const { status } = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.companion-cloud.config.ts', '--logLevel', 'error'], { cwd: client, stdio: 'inherit' })
    if (status !== 0) throw new Error('It could not be built')
    console.log(JSON.stringify(writeCompanionCloud({ code: fs.readFileSync(path.join(output, SCRIPT)), commit, folder: path.resolve(folder) }), null, 2))
  } finally { fs.rmSync(output, { recursive: true, force: true }) }
}
