/**
 * The execution-slots coordinator (effectful, composition-bound): keeps what is
 * on disk (Core's `class.json`, the wrapper, each project's shims and ledger)
 * in step with the project settings, gives agent processes their slot
 * environment and notes, and publishes the live state of the declared classes.
 *
 * Everything is gated on the active Core advertising `slots: 1`: with an older
 * Core nothing is written, injected or shown, and work runs as before.
 */
import {
  SLOT_PERSONA_LINE,
  isSlotScopeKey,
  shimCommands,
  slotDeclarations,
  slotLabel,
  slotLedgerFor,
  slotRoleNote,
  slotTurnNote,
  snapshotFingerprint,
  snapshotForProject,
  withSlotEnvironment,
  type DeclaredSlotClass,
  type ExecutionSlotClassSetting,
  type SlotClassView,
  type SlotLivenessProbes,
  type SlotReleaseRequest,
  type SlotsSnapshot,
} from '../domain'
import { createExecutionSlotsUseCases, type SlotReleasePreview, type SlotReleaseResult } from '../application'
import type { SlotStore, StaleSlotReleaser } from '../ports'
import {
  createFileSlotStore,
  declaredClassNames,
  defaultSlotProbes,
  projectBinDir,
  readAllLedgers,
  readLedger,
  removeClassDeclaration,
  syncProjectShims,
  watchSlotBells,
  wrapperPath,
  writeClassDeclaration,
  writeWrapper,
  type SlotPaths,
} from '../adapters/filesystem'
import { posixCommandShim, posixWrapper, shimFileName, windowsCommandShim, windowsWrapper } from '../shims'
import type { CoreSlotCommand } from '../adapters/core-cli'

/** A loaded project, as the composition sees it. `db` is only compared by identity. */
export interface SlotProject {
  id: string
  slug: string
  name: string
  db: unknown
}

export interface SlotsStateMessage {
  type: 'slots.state'
  available: boolean
  classes: SlotClassView[]
  timestamp: string
}

export interface ExecutionSlotsServiceDeps {
  paths: SlotPaths
  /** The loaded projects. */
  projects(): SlotProject[]
  /** The project's `executionSlots` setting, read now ([] when it cannot be read). */
  classesOf(project: SlotProject): ExecutionSlotClassSetting[]
  /** The active Core advertises `slots: 1`. */
  capability(): Promise<boolean>
  /** Node and Core's CLI, for the wrapper; null when no Core can be run. */
  coreCommand(): CoreSlotCommand | null
  stale: StaleSlotReleaser
  store?: SlotStore
  probes?: SlotLivenessProbes
  broadcast?(message: SlotsStateMessage): void
  /** Live state is re-read this often while classes are declared (default 2 s; crashes change no file). */
  pollMs?: number
  log?(line: string): void
}

export interface SlotEnvOptions {
  /** Detail after the project name in the holder label (a run, a mission…). */
  label?: string | null
  /** Inject even when the project declares no class yet (long-lived hosts pick up a later declaration). */
  always?: boolean
}

export interface ExecutionSlotsService {
  start(): Promise<void>
  dispose(): void
  available(): boolean
  /** Re-read one project's setting and rewrite what depends on it. */
  projectChanged(projectId: string): Promise<void>
  /** The project's classes when the capability is on, else []. */
  classesOf(projectId: string): ExecutionSlotClassSetting[]
  envFor(db: unknown, env: NodeJS.ProcessEnv, options?: SlotEnvOptions): NodeJS.ProcessEnv
  envForScope(slug: string, env: NodeJS.ProcessEnv, options?: SlotEnvOptions): NodeJS.ProcessEnv
  /** The mission/Intent turn line and the persona line, or null (zero tokens). */
  turnContext(projectId: string | null | undefined): { note: string; persona: string } | null
  /** The line rail and loop roles read, or null. */
  roleNote(db: unknown): string | null
  snapshot(projectId?: string | null): SlotsSnapshot
  preview(request: SlotReleaseRequest): SlotReleasePreview
  release(request: SlotReleaseRequest): Promise<SlotReleaseResult>
}

export function createExecutionSlotsService(deps: ExecutionSlotsServiceDeps): ExecutionSlotsService {
  const { paths } = deps
  const store = deps.store ?? createFileSlotStore(paths.root)
  const probes = deps.probes ?? defaultSlotProbes()
  const log = deps.log ?? ((line: string) => console.log(`[execution-slots] ${line}`))
  const delimiter = paths.platform === 'win32' ? ';' : ':'
  let available = false
  let disposed = false
  /** Classes last synced, per loaded project id. */
  const synced = new Map<string, { slug: string; classes: ExecutionSlotClassSetting[] }>()
  let timer: ReturnType<typeof setInterval> | null = null
  let stopBells: (() => void) | null = null
  let watchedKeys = ''
  let lastFingerprint = ''
  let emitQueued = false

  const readClasses = (project: SlotProject): ExecutionSlotClassSetting[] => {
    if (!isSlotScopeKey(project.slug)) return []
    try { return deps.classesOf(project) } catch { return [] }
  }

  function writeWrapperFile(): boolean {
    const command = deps.coreCommand()
    if (!command) { log('no runnable Core: the sr-slot wrapper was not written'); return false }
    const input = { node: command.node, coreBin: command.coreBin, root: paths.root }
    try {
      writeWrapper(paths, paths.platform === 'win32' ? windowsWrapper(input) : posixWrapper(input))
      return true
    } catch (error) {
      log(`could not write the sr-slot wrapper: ${(error as Error).message}`)
      return false
    }
  }

  /** Core's declarations from every project's ledger (machine classes are shared by all of them). */
  function reconcileDeclarations(slug: string, previousMachine: readonly string[]): void {
    const declarations = slotDeclarations(readAllLedgers(paths).map((ledger) => ({ slug: ledger.slug, classes: ledger.classes })))
    const own = declarations.filter((entry) => entry.scope === slug)
    for (const entry of own) writeClassDeclaration(paths.root, entry)
    for (const name of declaredClassNames(paths.root, slug)) if (!own.some((entry) => entry.name === name)) removeClassDeclaration(paths.root, slug, name)
    const machine = declarations.filter((entry) => entry.scope === 'machine')
    for (const entry of machine) writeClassDeclaration(paths.root, entry)
    for (const name of previousMachine) if (!machine.some((entry) => entry.name === name)) removeClassDeclaration(paths.root, 'machine', name)
  }

  function syncProject(project: SlotProject): void {
    const classes = readClasses(project)
    synced.set(project.id, { slug: project.slug, classes })
    if (!isSlotScopeKey(project.slug)) return
    try {
      const previous = readLedger(paths, project.slug)
      const ledger = classes.length ? slotLedgerFor(project.slug, classes) : null
      const shimDir = projectBinDir(paths, project.slug)
      const wrapper = wrapperPath(paths)
      const shims = shimCommands(classes).map(({ command, classes: names }) => ({
        file: shimFileName(command, paths.platform),
        content: paths.platform === 'win32'
          ? windowsCommandShim({ command, classes: names, wrapper, binDir: paths.binDir, projectBinDir: shimDir })
          : posixCommandShim({ command, classes: names, wrapper, binDir: paths.binDir }),
      }))
      syncProjectShims(paths, project.slug, ledger, shims)
      reconcileDeclarations(project.slug, previous?.classes.filter((entry) => entry.scope === 'machine').map((entry) => entry.name) ?? [])
    } catch (error) {
      log(`could not apply the slot classes of ${project.slug}: ${(error as Error).message}`)
    }
  }

  let refreshQueued = false
  /** Start (or retarget) polling once the current call is done: a project loaded late may declare the first class. */
  function queueRefresh(): void {
    if (refreshQueued || disposed) return
    refreshQueued = true
    queueMicrotask(() => { refreshQueued = false; if (!disposed) { refreshWatch(); emit() } })
  }

  /** A project not synced yet (loaded after start) gets its files once. */
  function ensureSynced(project: SlotProject): void {
    if (synced.has(project.id)) return
    syncProject(project)
    if (synced.get(project.id)?.classes.length) queueRefresh()
  }

  /** Projects loaded since the last sync get theirs once. */
  function discover(): void {
    if (!available) return
    for (const project of deps.projects()) ensureSynced(project)
  }

  function declared(): Array<DeclaredSlotClass & { projects: string[] }> {
    discover()
    const loaded = deps.projects()
    const entries = loaded.flatMap((project) => {
      const current = synced.get(project.id)
      return current && current.classes.length ? [{ id: project.id, slug: current.slug, classes: current.classes }] : []
    })
    return slotDeclarations(entries).map((entry) => ({ ...entry, projects: entries.filter((project) => entry.declaredBy.includes(project.slug)).map((project) => project.id) }))
  }

  const useCases = createExecutionSlotsUseCases({ available: () => available, declared, store, probes, stale: deps.stale })

  function emit(force = false): void {
    if (disposed || !deps.broadcast) return
    let snapshot: SlotsSnapshot
    try { snapshot = useCases.snapshot() } catch (error) { log(`could not read the slot store: ${(error as Error).message}`); return }
    const fingerprint = snapshotFingerprint(snapshot)
    if (!force && fingerprint === lastFingerprint) return
    lastFingerprint = fingerprint
    deps.broadcast({ type: 'slots.state', available: snapshot.available, classes: snapshot.classes, timestamp: new Date().toISOString() })
  }

  function emitSoon(): void {
    if (emitQueued) return
    emitQueued = true
    setTimeout(() => { emitQueued = false; emit() }, 100).unref?.()
  }

  /** Poll and watch only while something is declared. */
  function refreshWatch(): void {
    const keys = available ? declared().map((entry) => entry.key) : []
    if (!keys.length) {
      if (timer) { clearInterval(timer); timer = null }
      stopBells?.(); stopBells = null; watchedKeys = ''
      return
    }
    if (!timer) {
      timer = setInterval(() => { discover(); emit() }, deps.pollMs ?? 2_000)
      timer.unref?.()
    }
    const joined = keys.join('\n')
    if (joined !== watchedKeys) {
      stopBells?.()
      stopBells = watchSlotBells(paths.root, keys, emitSoon)
      watchedKeys = joined
    }
  }

  async function refreshCapability(): Promise<void> {
    const next = await deps.capability().catch(() => false)
    if (next === available) return
    available = next
    if (available) {
      log('the active Core advertises execution slots')
      writeWrapperFile()
      for (const project of deps.projects()) syncProject(project)
    } else {
      synced.clear()
    }
  }

  function projectBy(predicate: (project: SlotProject) => boolean): SlotProject | null {
    try { return deps.projects().find(predicate) ?? null } catch { return null }
  }

  function env(project: SlotProject | null, base: NodeJS.ProcessEnv, options: SlotEnvOptions): NodeJS.ProcessEnv {
    if (!available || !project || !isSlotScopeKey(project.slug)) return base
    ensureSynced(project)
    if (!options.always && !readClasses(project).length) return base
    return withSlotEnvironment(base, {
      slug: project.slug,
      label: slotLabel(project.name, options.label),
      binDir: paths.binDir,
      projectBinDir: projectBinDir(paths, project.slug),
      wrapper: wrapperPath(paths),
      delimiter,
    })
  }

  return {
    async start() {
      await refreshCapability()
      refreshWatch()
      emit(true)
    },
    dispose() {
      disposed = true
      if (timer) { clearInterval(timer); timer = null }
      stopBells?.(); stopBells = null
    },
    available: () => available,
    async projectChanged(projectId) {
      await refreshCapability()
      if (!available) return
      const project = projectBy((candidate) => candidate.id === projectId)
      if (project) syncProject(project)
      refreshWatch()
      emit()
    },
    classesOf(projectId) {
      if (!available) return []
      const project = projectBy((candidate) => candidate.id === projectId)
      return project ? readClasses(project) : []
    },
    envFor: (db, base, options = {}) => env(projectBy((project) => project.db === db), base, options),
    envForScope: (slug, base, options = {}) => env(projectBy((project) => project.slug === slug), base, options),
    turnContext(projectId) {
      if (!available || !projectId) return null
      const project = projectBy((candidate) => candidate.id === projectId)
      if (!project) return null
      ensureSynced(project)
      const note = slotTurnNote(readClasses(project))
      return note ? { note, persona: SLOT_PERSONA_LINE } : null
    },
    roleNote(db) {
      if (!available) return null
      const project = projectBy((candidate) => candidate.db === db)
      if (!project) return null
      ensureSynced(project)
      return slotRoleNote(readClasses(project))
    },
    snapshot(projectId) {
      const snapshot = useCases.snapshot()
      return projectId ? snapshotForProject(snapshot, projectId) : snapshot
    },
    preview: (request) => useCases.preview(request),
    async release(request) {
      const result = await useCases.release(request)
      // The person acted: every open view gets the state now.
      emit(true)
      return result
    },
  }
}

