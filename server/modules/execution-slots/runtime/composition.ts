/**
 * Production wiring: the slot store under the registry home, the Core that
 * Desktop selected (capability, Node and CLI) and Core's stale release. The
 * composition root supplies the loaded projects and their settings.
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveSpecrailsHome } from '../../../util/specrails-home'
import { resolveCoreNodeRuntime } from '../../../core-node-runtime'
import { findCoreAgentRuntimeEntry } from '../../agent-runtime/runtime/agent-runtime-loader'
import { slotPaths } from '../adapters/filesystem'
import { createCoreStaleReleaser, type CoreSlotCommand } from '../adapters/core-cli'
import { createExecutionSlotsService, type ExecutionSlotsService, type SlotProject, type SlotsStateMessage } from './service'
import type { ExecutionSlotClassSetting } from '../domain'

/** The selected Core's `runtime api` advertises `slots: 1` (contract 5.23); any failure reads as no. */
export async function coreAdvertisesSlots(): Promise<boolean> {
  try {
    const { loadCoreAgentRuntime } = await import('../../agent-runtime/runtime/agent-runtime-loader')
    return (await loadCoreAgentRuntime()).api?.capabilities?.slots === 1
  } catch {
    return false
  }
}

/** Node plus Core's CLI entry (`<package>/bin/specrails-core.mjs`) of the selected runtime. */
export function selectedCoreSlotCommand(): CoreSlotCommand | null {
  const entry = findCoreAgentRuntimeEntry()
  if (!entry) return null
  const coreBin = join(dirname(entry), '..', '..', 'bin', 'specrails-core.mjs')
  return existsSync(coreBin) ? { node: resolveCoreNodeRuntime(), coreBin } : null
}

export function createDesktopExecutionSlots(options: {
  projects(): SlotProject[]
  classesOf(project: SlotProject): ExecutionSlotClassSetting[]
  broadcast(message: SlotsStateMessage): void
  env?: NodeJS.ProcessEnv
}): ExecutionSlotsService {
  const paths = slotPaths({ home: resolveSpecrailsHome(), env: options.env ?? process.env })
  return createExecutionSlotsService({
    paths,
    projects: options.projects,
    classesOf: options.classesOf,
    capability: coreAdvertisesSlots,
    coreCommand: selectedCoreSlotCommand,
    stale: createCoreStaleReleaser({ command: selectedCoreSlotCommand, root: paths.root }),
    broadcast: options.broadcast,
  })
}
