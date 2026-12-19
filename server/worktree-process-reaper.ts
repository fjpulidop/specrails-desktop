/**
 * Composition of the app-wide worktree process reaper.
 *
 * The reaper (terminals capability) needs every live owner across projects to
 * know what must survive when a checkout is released: agent sessions,
 * registered background processes and terminal shells, the same roots the app
 * Resources view attributes (`listAppResourceRoots`). This file binds that view
 * and the registered project checkouts at startup.
 */
import os from 'os'
import path from 'path'
import type { ProjectRegistry } from './project-registry'
import { listAppResourceRoots } from './app-resources-router'
import { getProjectRepositories } from './project-repositories'
import { resolveSpecrailsHome } from './util/specrails-home'
import { createProcessTableReader } from './modules/terminals/runtime/resource-sampler'
import {
  createWorktreeProcessReaper, installWorktreeProcessReaper,
  type WorktreeProcessReaper, type WorktreeProcessReaperDeps,
} from './modules/terminals/runtime/worktree-process-reaper'
import { reapWorktreeContainers } from './modules/terminals/runtime/worktree-container-reaper'

type Registry = Pick<ProjectRegistry, 'listContexts' | 'getProjectRow' | 'desktopDb' | 'listProjects'>

/** Paths whose ancestors (and themselves) are never reaped: homes, the server cwd, every project checkout. */
function forbiddenReapPaths(registry: Pick<Registry, 'listProjects'>): string[] {
  const specrailsHome = resolveSpecrailsHome()
  const userHome = os.homedir()
  const out = [userHome, specrailsHome, path.join(specrailsHome, '.specrails'), process.cwd()]
  try {
    for (const project of registry.listProjects()) {
      out.push(project.path)
      try {
        for (const repo of getProjectRepositories(project)) out.push(repo.path)
      } catch { /* a malformed repository list still protects the project path */ }
    }
  } catch { /* the registry is unavailable: the static paths still apply */ }
  return out
}

export function installAppWorktreeProcessReaper(
  registry: Registry,
  overrides: Partial<WorktreeProcessReaperDeps> = {},
): WorktreeProcessReaper {
  const reaper = createWorktreeProcessReaper({
    readProcessTable: createProcessTableReader(),
    listProtectedRootPids: (table) => listAppResourceRoots(registry, table).map((root) => root.pid),
    listForbiddenPaths: () => forbiddenReapPaths(registry),
    reapContainers: (paths, context) => reapWorktreeContainers(paths, { windows: process.platform === 'win32', context }),
    ...overrides,
  })
  installWorktreeProcessReaper(reaper)
  return reaper
}
