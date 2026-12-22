/**
 * The demo runs part of the server in the page (`src/demo-mode/companion/door.ts`): the mobile gateway
 * and the MCP v2 tools, as they are. These are the modules that read the disk, a process or a database,
 * and what answers in their place. A server module that is not here runs unchanged.
 */
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

const standIns = resolve(import.meta.dirname, 'src/demo-mode/companion/stand-ins'), server = resolve(import.meta.dirname, '../server')

export const NODE_STAND_INS: Record<string, string> = {
  crypto: 'node-crypto', path: 'node-path', os: 'node-system', fs: 'node-system', string_decoder: 'node-string-decoder', perf_hooks: 'node-perf-hooks', express: 'express',
}
export const SERVER_STAND_INS: Record<string, string> = {
  'desktop-db': 'databases', 'modules/agents/runtime/agent-store': 'databases', 'mobile/mobile-devices': 'databases',
  'mobile/mobile-event-bus': 'event-bus',
  'project-repositories': 'machine', auth: 'machine', 'attachment-manager': 'machine', 'worktree-env-discovery': 'machine',
  'modules/repository-access/adapters/runtime': 'machine', 'transient-children': 'machine', 'modules/terminals/runtime/background-process-service': 'machine',
  'modules/terminals/runtime/mission-checkout': 'machine', 'modules/terminals/runtime/app-urls': 'machine', 'modules/terminals/runtime/terminal-manager': 'machine',
  'feature-flags': 'features',
  'modules/tapflow/index': 'machine', 'modules/tapflow': 'machine',
}

export function serverInThePage(): Plugin {
  const byFile = new Map(Object.entries(SERVER_STAND_INS).map(([module, standIn]) => [resolve(server, module), resolve(standIns, `${standIn}.ts`)]))
  return {
    name: 'demo:server-in-the-page',
    enforce: 'pre',
    resolveId(source, importer) {
      const from = importer?.split('?')[0]
      if (!from?.startsWith(`${server}/`) && !from?.startsWith(`${standIns}/`) && from !== resolve(standIns, '../door.ts')) return null
      const builtin = NODE_STAND_INS[source.replace(/^node:/, '')]
      if (builtin) return resolve(standIns, `${builtin}.ts`)
      return source.startsWith('.') ? byFile.get(resolve(from, '..', source)) ?? null : null
    },
  }
}
