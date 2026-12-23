/**
 * Opens on this computer every project of a profile, one after another and without anybody waiting: what this computer
 * already has is linked, what is on GitHub is cloned, and the rest is for the person. Each one is opened as when it is
 * opened alone, so what goes wrong is of that one. Only without a session or a connection there is no point in going on:
 * it stops there, and asked again it goes on with what is left.
 *
 * The list lives as long as the app: after a restart what was opened stays open, and the rest is again not open here.
 */
import path from 'path'
import { canClone } from '../../../util/github-url'
import type { CloudErrorCode, OpeningPlan, OpeningView, ProjectMeta } from '../domain/contract'
import type { CloneFolders, FoundRepository } from './clone-folders'
import { CloudError, refusalOf } from './refusal'
import { sameRemote } from './repository-match'

export interface RepositoryFolder { name: string; path: string }
/** `others`: folders of this computer that have its other repositories. */
export type OpenFrom = { projectId: string } | { path: string; others?: RepositoryFolder[] } | { destination: string; others?: RepositoryFolder[] }

/** A project of the cloud, as it is known here now. */
export interface CloudProject { id: string; name: string; /** Where it is open here. */ projectId: string | null; repositories: ProjectMeta['repositories'] }
export interface OpeningPorts {
  /** The projects of a profile. Undefined: there is no such profile. */
  projects(profileId: string): CloudProject[] | undefined
  /** The projects of this computer that are in no profile, with where their main repository comes from. */
  locals(): Array<{ projectId: string; name: string; remote: string | null }>
  /** It is the main folder of a project that is in a profile already. */
  isTaken(folder: string): boolean
  open(id: string, from: OpenFrom): Promise<string>
  folders: CloneFolders
  /** Something of the list is different. */
  changed(): void
}

interface Item { id: string; state: 'waiting' | 'opening' | 'opened' | 'manual' | 'failed'; why?: CloudErrorCode; detail?: string }
interface Opening { profileId: string; folder: string; running: boolean; items: Item[] }

/** Nothing else can be opened either. */
const STOPS: ReadonlySet<CloudErrorCode> = new Set<CloudErrorCode>(['signed_out', 'waiting', 'offline'])

export function createProfileOpener(ports: OpeningPorts) {
  const { folders } = ports
  let list: Opening | null = null
  /** Only one is opened at a time, also when a list is closed and another one begins. */
  let last: Promise<void> = Promise.resolve()

  const projectOf = (profileId: string, id: string): CloudProject | undefined => ports.projects(profileId)?.find(project => project.id === id)
  function placeOf(folder: string): string { try { return folders.check(folder) } catch (error) { throw new CloudError('folder', (error as Error).message) } }

  /** Null: the person has to bring it. */
  async function wayTo({ name, repositories }: CloudProject, folder: string): Promise<OpenFrom | null> {
    const remote = repositories.find(({ primary }) => primary)?.remote
    if (!remote) return null
    const locals = ports.locals().filter(local => sameRemote(local.remote, remote)), local = locals.find(one => one.name === name) ?? locals[0]
    if (local) return { projectId: local.projectId }
    const found = await folders.repositories(folder), isOf = (wanted: string) => (repository: FoundRepository) => sameRemote(repository.remote, wanted)
    const others = repositories.flatMap(repository => { const there = repository.primary || !repository.remote ? undefined : found.find(isOf(repository.remote)); return there ? [{ name: repository.name, path: there.path }] : [] })
    const there = found.find(repository => isOf(remote)(repository) && !ports.isTaken(repository.path))
    if (there) return { path: there.path, others }
    return canClone(remote) ? { destination: folders.free(folder, path.posix.basename(remote)), others } : null
  }

  async function openNext(profileId: string, folder: string, item: Item): Promise<void> {
    const project = projectOf(profileId, item.id)
    // Taken out of the cloud, or opened alone, since the list was made.
    if (!project || project.projectId) return
    item.state = 'opening'
    ports.changed()
    try {
      const from = await wayTo(project, folder)
      if (from && 'destination' in from) folders.make(folder)
      if (from) await ports.open(item.id, from)
      item.state = from ? 'opened' : 'manual'
    } catch (error) {
      // Opened alone meanwhile, it is what was wanted; taken out of the cloud, there is nothing to say of it.
      const now = projectOf(profileId, item.id)
      if (!now || now.projectId) { item.state = 'opened'; return }
      const refusal = refusalOf(error)
      if (!refusal) console.error('[cloud-profiles] a project could not be opened:', error)
      Object.assign(item, { state: 'failed', why: refusal?.code ?? 'server', detail: refusal?.detail ?? '' })
    }
  }
  async function run(mine: Opening): Promise<void> {
    try {
      for (const item of mine.items) {
        if (list !== mine) return
        if (item.state !== 'waiting') continue
        await openNext(mine.profileId, mine.folder, item)
        if (item.why && STOPS.has(item.why)) return
      }
    } catch (error) {
      // Closed in the middle, the database is not there any more.
      if (list === mine) console.error('[cloud-profiles] opening a profile failed:', error)
    } finally {
      mine.running = false
      if (list === mine) ports.changed()
    }
  }

  return {
    /** Null when there is no list, or its profile is gone. What was opened by any other way is opened; what left the cloud or this computer is not in it. */
    view(): OpeningView | null {
      const projects = list && ports.projects(list.profileId)
      if (!list || !projects) return null
      const items = list.items.flatMap(({ id, state, why, detail }): OpeningView['items'] => {
        const project = projects.find(one => one.id === id)
        if (!project || (state === 'opened' && !project.projectId)) return []
        // While it is being opened there is something left to do with it: it is not opened until that ends.
        if (project.projectId && state !== 'opening') return [{ id, name: project.name, state: 'opened', projectId: project.projectId }]
        return [{ id, name: project.name, state, ...(state === 'failed' ? { why, ...(detail ? { detail } : {}) } : {}) }]
      })
      return items.length ? { profileId: list.profileId, folder: list.folder, running: list.running, items } : null
    },
    async plan(profileId: string, folder: string): Promise<OpeningPlan> {
      const projects = ports.projects(profileId), place = placeOf(folder)
      if (!projects) throw new CloudError('not_found')
      const items: OpeningPlan['items'] = []
      for (const project of projects.filter(({ projectId }) => !projectId)) {
        const from = await wayTo(project, place)
        items.push({ id: project.id, name: project.name, how: !from ? 'manual' : 'destination' in from ? 'clone' : 'link' })
      }
      return { folder: place, items }
    },
    /** Begins, and does not wait for any. Asked again while it runs it is the same one; afterwards, it goes on with what is not open. */
    start(profileId: string, folder: string): void {
      const projects = ports.projects(profileId)
      if (!projects) throw new CloudError('not_found')
      if (list?.running && ports.projects(list.profileId)) {
        if (list.profileId === profileId) return
        throw new CloudError('opening')
      }
      const place = placeOf(folder), before = list?.profileId === profileId ? list.items.filter(({ state }) => state === 'opened').map(({ id }) => id) : []
      const items = projects.filter(({ id, projectId }) => !projectId || before.includes(id)).map(({ id, projectId }): Item => ({ id, state: projectId ? 'opened' : 'waiting' }))
      if (items.every(({ state }) => state === 'opened')) return
      const mine: Opening = list = { profileId, folder: place, running: true, items }
      ports.changed()
      last = last.then(() => run(mine))
    },
    /** The one being opened is finished; what is left of the list is not opened. */
    close(profileId: string): void {
      if (list?.profileId !== profileId) return
      list = null
      ports.changed()
    },
    stop(): void { list = null },
  }
}
