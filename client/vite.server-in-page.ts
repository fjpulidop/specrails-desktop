/**
 * Two pages run part of the server by themselves, as it is: the web demo's phone (`src/demo-mode/companion/`)
 * and Companion over the cloud (`src/companion-cloud/`). These are the modules that read the disk, a process
 * or a database, and what answers in their place. A server module that is not here runs unchanged.
 *
 * What both need is in `src/server-in-page/stand-ins/`; what depends on where the data comes from, in the
 * `stand-ins/` of each page.
 */
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

/** By module, the file that answers for it: `shared/…` is of both. */
interface PageServer { /** Where its code is. */ folder: string; node: Record<string, string>; server: Record<string, string> }

const NODE = { crypto: 'shared/node-crypto', path: 'shared/node-path', string_decoder: 'shared/node-string-decoder', perf_hooks: 'shared/node-perf-hooks', express: 'shared/express' }
const SERVER = {
  'mobile/mobile-event-bus': 'shared/event-bus',
  'desktop-db': 'databases', 'modules/agents/runtime/agent-store': 'databases', 'mobile/mobile-devices': 'databases',
  'project-repositories': 'machine', auth: 'machine', 'attachment-manager': 'machine', 'worktree-env-discovery': 'machine',
  'modules/repository-access/adapters/runtime': 'machine', 'transient-children': 'machine', 'modules/terminals/runtime/background-process-service': 'machine',
  'modules/terminals/runtime/mission-checkout': 'machine', 'modules/terminals/runtime/app-urls': 'machine', 'modules/terminals/runtime/terminal-manager': 'machine',
  'util/win-spawn': 'machine',
  'feature-flags': 'features',
  'modules/tapflow/index': 'machine', 'modules/tapflow': 'machine',
}

export const DEMO_PAGE: PageServer = {
  folder: 'src/demo-mode/companion',
  node: { ...NODE, os: 'node-system', fs: 'node-system' },
  server: { ...SERVER, 'git-diagnostics': 'machine' },
}

/** What it reads is laid out as Desktop's own files, in memory: more of the server runs unchanged. */
export const CLOUD_PAGE: PageServer = {
  folder: 'src/companion-cloud',
  node: { ...NODE, os: 'node-os', fs: 'node-fs' },
  server: { ...SERVER, 'internal-api': 'internal-api' },
}

export function serverInThePage(page: PageServer): Plugin {
  const at = (path: string): string => resolve(import.meta.dirname, path), server = at('../server'), shared = at('src/server-in-page'), folder = at(page.folder)
  const standIn = (name: string): string => name.startsWith('shared/') ? resolve(shared, 'stand-ins', `${name.slice('shared/'.length)}.ts`) : resolve(folder, 'stand-ins', `${name}.ts`)
  const byFile = new Map(Object.entries(page.server).map(([module, name]) => [resolve(server, module), standIn(name)]))
  return {
    name: 'server-in-the-page',
    enforce: 'pre',
    // The user's guide, which its code reads, is beside it: out of the client's folder.
    config: () => ({ server: { fs: { allow: [at('..')] } } }),
    resolveId(source, importer) {
      const from = importer?.split('?')[0]
      if (!from || ![server, shared, folder].some(place => from.startsWith(`${place}/`))) return null
      // A test is not part of the page: what it asks of Node is Node's.
      const builtin = from.includes('/__tests__/') ? undefined : page.node[source.replace(/^node:/, '')]
      if (builtin) return standIn(builtin)
      return source.startsWith('.') ? byFile.get(resolve(from, '..', source)) ?? null : null
    },
  }
}
