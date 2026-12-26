/**
 * Opens on this computer every project of a profile, one after another and without anybody waiting: what this computer
 * already has is linked, what is on GitHub is cloned, and the rest is for the person. Each one is opened as when it is
 * opened alone, so what goes wrong is of that one. Only without a session or a connection there is no point in going on:
 * it stops there, and asked again it goes on with what is left.
 *
 * Nobody says here which project is which, so a project of this computer is only linked when there is no doubt (`twinOf`):
 * what it has goes to the other computers, and nothing takes it apart again. With a doubt, it is for the person.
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
/** A project of this computer that is in no profile, with where its main repository comes from. */
export interface LocalProject { projectId: string; name: string; remote: string | null }
export interface OpeningPorts {
  /** The projects of a profile. Undefined: there is no such profile. */
  projects(profileId: string): CloudProject[] | undefined
  /** The ones of every profile that are not open here. */
  unopened(): CloudProject[]
  locals(): LocalProject[]
  /** It is the main folder of a project of this computer, also when the folder is not there any more: opened from it, it would be that project. */
  isTaken(folder: string): boolean
  open(id: string, from: OpenFrom): Promise<string>
  /** One could not be opened, and it is in no list that the person can see. */
  notOpened(id: string, why: CloudErrorCode, detail: string): void
  folders: CloneFolders
  /** Something of the list is different. */
  changed(): void
}

/** For the person: one of these projects of this computer may be it, by their names. With none, this app has nowhere to bring it from. */
interface ByHand { candidates: string[] }
interface Item { id: string; state: 'waiting' | 'opening' | 'opened' | 'manual' | 'failed'; why?: CloudErrorCode; detail?: string; candidates?: string[] }
interface Opening { profileId: string; folder: string; running: boolean; items: Item[] }

/** Nothing else can be opened either. */
const STOPS: ReadonlySet<CloudErrorCode> = new Set<CloudErrorCode>(['signed_out', 'waiting', 'offline'])

const mainRemote = ({ repositories }: CloudProject): string | null => repositories.find(({ primary }) => primary)?.remote ?? null
const isLike = (project: CloudProject, local: LocalProject): boolean => sameRemote(local.remote, mainRemote(project)) && local.name.toLowerCase() === project.name.toLowerCase()
/**
 * The project of this computer that a project of the cloud is without any doubt: of the same repository and with the same name, when
 * nothing else is like that, here or there. A repository may have several projects, so being the only one of it here proves nothing.
 */
export function twinOf(project: CloudProject, locals: LocalProject[], unopened: CloudProject[]): LocalProject | undefined {
  const [local, another] = locals.filter(one => isLike(project, one))
  return local && !another && !unopened.some(other => other.id !== project.id && isLike(other, local)) ? local : undefined
}
/** The one with that name first: a repository may have been cloned more than once. */
function folderOf(found: FoundRepository[], remote: string, name: string): FoundRepository | undefined {
  const same = found.filter(repository => sameRemote(repository.remote, remote))
  return same.find(({ path: folder }) => path.basename(folder) === name) ?? same[0]
}

export function createProfileOpener(ports: OpeningPorts) {
  const { folders } = ports
  let list: Opening | null = null, stopped = false
  /** Only one is opened at a time, also when a list is closed and another one begins. */
  let last: Promise<void> = Promise.resolve()

  const projectOf = (profileId: string, id: string): CloudProject | undefined => ports.projects(profileId)?.find(project => project.id === id)
  function placeOf(folder: string): string { try { return folders.check(folder) } catch (error) { throw new CloudError('folder', (error as Error).message) } }

  /** `given`: folders that are already for others of the same plan. */
  async function wayTo(project: CloudProject, folder: string, given: ReadonlySet<string> = new Set()): Promise<OpenFrom | ByHand> {
    const { name, repositories } = project, remote = mainRemote(project)
    if (!remote) return { candidates: [] }
    const locals = ports.locals().filter(local => sameRemote(local.remote, remote)), unopened = ports.unopened(), twin = twinOf(project, locals, unopened)
    if (twin) return { projectId: twin.projectId }
    // The ones that are another project of the cloud are not this one.
    const candidates = locals.filter(local => !unopened.some(other => twinOf(other, locals, unopened) === local))
    if (candidates.length) return { candidates: candidates.map(local => local.name) }
    const found = await folders.repositories(folder), there = folderOf(found.filter(({ path: place }) => !ports.isTaken(place) && !given.has(place)), remote, name)
    // Each folder is one of its repositories: two of them may come from the same place.
    const left = found.filter(repository => repository !== there), others: RepositoryFolder[] = []
    for (const repository of repositories) {
      const other = repository.primary || !repository.remote ? undefined : folderOf(left, repository.remote, repository.name)
      if (other) { left.splice(left.indexOf(other), 1); others.push({ name: repository.name, path: other.path }) }
    }
    if (there) return { path: there.path, others }
    return canClone(remote) ? { destination: folders.free(folder, path.posix.basename(remote), ports.isTaken), others } : { candidates: [] }
  }

  async function openNext(profileId: string, folder: string, item: Item): Promise<void> {
    const project = projectOf(profileId, item.id)
    // Taken out of the cloud, or opened alone, since the list was made.
    if (!project || project.projectId) return
    item.state = 'opening'
    ports.changed()
    try {
      const way = await wayTo(project, folder)
      if ('candidates' in way) { Object.assign(item, { state: 'manual', candidates: way.candidates }); return }
      if ('destination' in way) folders.make(folder)
      await ports.open(item.id, way)
      item.state = 'opened'
    } catch (error) {
      // Opened alone meanwhile, it is what was wanted; taken out of the cloud, there is nothing to say of it.
      const now = projectOf(profileId, item.id)
      if (!now || now.projectId) { item.state = 'opened'; return }
      const refusal = refusalOf(error)
      if (!refusal) console.error('[cloud-profiles] a project could not be opened:', error)
      const why = refusal?.code ?? 'server', detail = refusal?.detail ?? ''
      Object.assign(item, { state: 'failed', why, detail })
      // The person closed the list and was told that this one would be finished. One that is in the next list is said there.
      if (!stopped && !list?.items.some(({ id }) => id === item.id)) ports.notOpened(item.id, why, detail)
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
    /**
     * Null when there is no list, its profile is gone, or it ended with everything open and the profile has more by now: what it said is over.
     * What was opened by any other way is opened; what left the cloud or this computer is not in it.
     */
    view(): OpeningView | null {
      const projects = list && ports.projects(list.profileId)
      if (!list || !projects) return null
      const items = list.items.flatMap(({ id, state, why, detail, candidates }): OpeningView['items'] => {
        const project = projects.find(one => one.id === id)
        if (!project || (state === 'opened' && !project.projectId)) return []
        // While it is being opened there is something left to do with it: it is not opened until that ends.
        if (project.projectId && state !== 'opening') return [{ id, name: project.name, state: 'opened', projectId: project.projectId }]
        return [{ id, name: project.name, state, ...(state === 'failed' ? { why, ...(detail ? { detail } : {}) } : {}), ...(state === 'manual' && candidates?.length ? { candidates } : {}) }]
      })
      const isOver = !list.running && items.every(({ state }) => state === 'opened') && projects.some(({ projectId }) => !projectId)
      return items.length && !isOver ? { profileId: list.profileId, folder: list.folder, running: list.running, items } : null
    },
    async plan(profileId: string, folder: string): Promise<OpeningPlan> {
      const projects = ports.projects(profileId), place = placeOf(folder)
      if (!projects) throw new CloudError('not_found')
      const items: OpeningPlan['items'] = [], given = new Set<string>()
      for (const project of projects.filter(({ projectId }) => !projectId)) {
        const way = await wayTo(project, place, given)
        if ('path' in way) given.add(way.path)
        items.push({ id: project.id, name: project.name, how: 'candidates' in way ? 'manual' : 'destination' in way ? 'clone' : 'link', ...('candidates' in way && way.candidates.length ? { candidates: way.candidates } : {}) })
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
    stop(): void { stopped = true; list = null },
  }
}
