// Which projects the chosen profile shows. Pure. `local` is a project in no profile.

import type { Buildable, BuildView, CloudProjectView, CloudView, ComputerView, ProfileView } from './types'

/** What is shown now: `all`, `local` or a profile. Everything while the feature is off, or when the chosen profile is gone. */
export function shownProfile(cloud: CloudView): string {
  if (!cloud.enabled) return 'all'
  return cloud.active === 'local' || cloud.profiles.some(({ id }) => id === cloud.active) ? cloud.active : 'all'
}
type InCloud = readonly CloudProjectView[]
/** The profile a project of this computer is in. */
export const profileOfProject = (inCloud: InCloud, projectId: string): string => inCloud.find((project) => project.projectId === projectId)?.profileId ?? 'local'
export const isProjectShown = (shown: string, inCloud: InCloud, projectId: string): boolean => shown === 'all' || profileOfProject(inCloud, projectId) === shown
/** The same list when all of them are shown. */
export function shownProjects<Project extends { id: string }>(projects: Project[], shown: string, inCloud: InCloud): Project[] {
  return shown === 'all' ? projects : projects.filter(({ id }) => isProjectShown(shown, inCloud, id))
}
/** The projects of what is shown that are in the cloud and not on this computer. */
export function unopenedProjects(projects: ReadonlyArray<{ id: string }>, shown: string, inCloud: InCloud): CloudProjectView[] {
  return inCloud.filter((project) => (shown === 'all' || project.profileId === shown) && !projects.some(({ id }) => id === project.projectId))
}
/** The profiles worth opening whole: with two or more of these projects, which are not on this computer. A single one is opened by itself. */
export const profilesToOpen = (profiles: readonly ProfileView[], unopened: InCloud): ProfileView[] => profiles.filter(({ id, name }) => name !== null && unopened.filter((project) => project.profileId === id).length > 1)
/** The repository to clone when the app can do it by itself: only from GitHub (`server/util/github-url.ts`). Of another server the person clones it, and opens its folder. */
export const remoteToClone = ({ remote }: CloudProjectView): string | null => remote?.startsWith('github.com/') ? remote : null
/** Every project once the person moves one of the shown ones: those they do not see keep their place. */
export function orderAfterMove(all: readonly string[], shown: readonly string[], from: number, to: number): string[] {
  const moved = [...shown]
  moved.splice(to, 0, ...moved.splice(from, 1))
  const visible = new Set(shown)
  let next = 0
  return all.map((id) => visible.has(id) ? moved[next++]! : id)
}

type Builds = Pick<CloudView, 'builds'>
/** The other computer that has the turn of this very Spec or chain, or null. */
export function builtElsewhere(cloud: Builds, projectId: string | null, item: Buildable): BuildView | null {
  return cloud.builds.find((build) => !build.computer.here && build.projectId === projectId
    && ('spec' in item ? 'spec' in build.item && build.item.spec === item.spec : 'chain' in build.item && build.item.chain === item.chain)) ?? null
}
/**
 * The same for a Spec that may be in a chain. Only its own turn says so: one of a chain that another computer
 * moves may be finished, or be built here. With both on the same computer it is the chain, which is taken whole.
 */
export function specBuiltElsewhere(cloud: Builds, projectId: string | null, spec: number, chain?: string): BuildView | null {
  const own = builtElsewhere(cloud, projectId, { spec }), whole = own && chain ? builtElsewhere(cloud, projectId, { chain }) : null
  return whole && whole.computer.id === own?.computer.id ? whole : own
}

/** Clashes to settle in the projects of a profile, or of the ones in none (`local`). */
export const conflictsOfProfile = (cloud: CloudView, profileId: string): number => cloud.conflicts.filter(({ projectId }) => projectId !== null && profileOfProject(cloud.projects, projectId) === profileId).length
/** Computers that are in and whose letters were not compared here: keys do not pass between them and this one. */
export const comparableComputers = (cloud: CloudView): ComputerView[] => cloud.computers.filter(({ compare, compared, phone }) => compare && !compared && !phone)
/** There is a phone that may be taking notices from a computer that goes: one compared here that shows none is of a cloud that never carried them. */
export const phoneMayHear = (cloud: CloudView): boolean => cloud.computers.some(({ phone, state, compared, notices }) => phone && state === 'approved' && (notices || !compared))
/** Other computers, and phones, that wait for the person to let them in from here. */
export const waitingComputers = (cloud: CloudView): ComputerView[] => cloud.session === 'in' ? cloud.computers.filter((computer) => computer.state === 'pending' && !computer.here) : []
/** Something only the person can solve. */
export function needsAttention(cloud: CloudView): boolean {
  return cloud.session === 'waiting' || cloud.conflicts.length > 0 || waitingComputers(cloud).length > 0 || cloud.untrusted.some(({ why }) => why === 'other_key') || cloud.profiles.some(({ sync }) => sync.state === 'attention')
}
