/**
 * The identity of the Core package Desktop runs, by content, and where Core
 * builds retained by an older version of the app are kept on disk.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const SHIPPED = ['package.json', 'dist', 'bin', 'templates', 'schemas', 'commands', 'integration-contract.json', 'pinned-versions.json']

function packageRoot(file: string): string {
  let directory = path.dirname(fs.realpathSync(file))
  for (;;) {
    const manifest = path.join(directory, 'package.json')
    if (fs.existsSync(manifest)) {
      const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'))
      if (pkg.name === 'specrails-core') return directory
    }
    const parent = path.dirname(directory)
    if (directory === parent) throw new Error('Core runtime does not resolve to an identifiable package')
    directory = parent
  }
}

/** Content identity of the package a Core CLI belongs to: it also detects same-size edits with preserved timestamps. */
export function runtimeEntryFingerprint(cli: string): string {
  let root: string
  try { root = packageRoot(cli) } catch { return createHash('sha256').update(fs.readFileSync(cli)).digest('hex') }
  return treeDigest(root, SHIPPED)
}

function treeDigest(root: string, entries: readonly string[]): string {
  const hash = createHash('sha256')
  let files = 0, bytes = 0
  const visit = (relative: string): void => {
    const file = path.join(root, relative), stat = fs.lstatSync(file)
    if (stat.isSymbolicLink()) throw new Error('Core runtime package contains a symbolic link')
    if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) visit(path.posix.join(relative, name))
    else if (stat.isFile()) {
      if (++files > 100_000 || (bytes += stat.size) > 1024 * 1024 * 1024) throw new Error('Core runtime package is larger than a package can be')
      hash.update(JSON.stringify([relative, stat.size])).update('\0').update(fs.readFileSync(file)).update('\0')
    } else throw new Error('Core runtime package contains a nonregular file')
  }
  for (const entry of entries) if (fs.existsSync(path.join(root, entry))) visit(entry)
  return hash.digest('hex')
}

let sharedPackageCache: string | null = null
/**
 * Where an older version of the app kept one copy of each Core build its runs
 * started with. Nothing is added to it any more; the scheduled collection
 * (agent-runtime-package-schedule.ts) empties it of what no saved run names.
 */
export function configureSharedRuntimePackageCache(directory: string | null): void { sharedPackageCache = directory ? path.resolve(directory) : null }
export function sharedRuntimePackageCache(): string | null { return sharedPackageCache }
