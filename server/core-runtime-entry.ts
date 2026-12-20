// Where the Core package Desktop is paired with lives on disk: its module entry and
// its command line. Everything that starts a Core process (the session host, the
// verification, the slots) finds it here.

import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { getCoreRuntimeStatus } from './core-runtime'

/** An explicit or bundled installation is authoritative: never silently replace
 * a broken production bundle with a developer's checkout. */
export function findCoreAgentRuntimeEntry(): string | null {
  const explicit = process.env.SPECRAILS_CORE_RUNTIME_PATH
  if (explicit) {
    const entry = resolve(explicit)
    return existsSync(entry) ? entry : null
  }
  const selected = getCoreRuntimeStatus()
  if (selected.error) return null
  if (selected.runtime) {
    const entry = join(selected.runtime.root, 'dist', 'agent-runtime', 'index.js')
    if (existsSync(entry)) return entry
    // Match Desktop's activated Core package, including managed upgrades. A
    // missing API must never load an older bundle behind an active framework.
    if (process.env.NODE_ENV === 'production' || ['managed', 'override', 'bundled'].includes(selected.runtime.source)) return null
  }
  try {
    return createRequire(join(process.cwd(), 'package.json')).resolve('specrails-core/agent-runtime')
  } catch { /* A source checkout can use the sibling Core build. */ }
  if (process.env.NODE_ENV !== 'production') {
    const entry = resolve(process.cwd(), '..', 'specrails-core', 'dist', 'agent-runtime', 'index.js')
    if (existsSync(entry)) return entry
  }
  return null
}

export function findCoreAgentRuntimeCli(): string | null {
  const entry = findCoreAgentRuntimeEntry()
  if (!entry) return null
  const cli = join(dirname(entry), 'cli.js')
  return existsSync(cli) ? cli : null
}
