import { useEffect, useMemo, useRef } from 'react'
import { useDesktop, type DesktopProject } from '../../../hooks/useDesktop'
import { cloudApi } from '../lib/cloud-api'
import { isProjectShown, profileOfProject, shownProfile, shownProjects, unopenedProjects } from '../lib/profile-projects'
import type { CloudProjectView, CloudView } from '../lib/types'
import { useCloud } from './useCloud'

const NONE: ReadonlySet<string> = new Set()
const inProfiles = (cloud: CloudView): CloudProjectView[] => cloud.projects

interface ShownProjects {
  /** The projects of the chosen profile: the very list of the app while the feature is off or everything is shown. */
  projects: DesktopProject[]
  /** The rest. Their missions are hidden with them. */
  hidden: ReadonlySet<string>
  /** In the cloud and not on this computer yet. */
  unopened: CloudProjectView[]
}

/** What the lists of projects show. The app itself keeps knowing them all (`useDesktop`). */
export function useShownProjects(): ShownProjects {
  const { projects } = useDesktop()
  const profile = useCloud(shownProfile), inCloud = useCloud(inProfiles)
  return useMemo(() => {
    const shown = shownProjects(projects, profile, inCloud)
    return { projects: shown, hidden: shown === projects ? NONE : new Set(projects.filter((project) => !shown.includes(project)).map(({ id }) => id)), unopened: unopenedProjects(projects, profile, inCloud) }
  }, [projects, profile, inCloud])
}

/** A project that has just been opened from the cloud appears a moment before it is in its profile. */
const LINKED_WITHIN_MS = 4_000

/**
 * Keeps the open project and the chosen profile together. The person chooses a profile: its
 * first project opens, or none. The open project goes elsewhere by any other way (a
 * notification, the inbox, it was just put in a profile), or the profile comes back with
 * the person's signing in: the profile follows it.
 */
export function useProjectFollowsProfile(): void {
  const { projects, activeProjectId, setActiveProjectId, isLoading } = useDesktop()
  const enabled = useCloud((cloud) => cloud.enabled), session = useCloud((cloud) => cloud.session), shown = useCloud(shownProfile), inCloud = useCloud(inProfiles)
  const last = useRef<string | null>(null), lastSession = useRef<CloudView['session'] | null>(null)
  // The profile this asked for itself, following the project: its arrival is not the person choosing one.
  const followed = useRef<string | null>(null)
  const leftWithout = useRef(false)
  useEffect(() => {
    if (!enabled || isLoading) return
    // Signed out there was no profile to show: the one that is back is the one of before, and nobody chose it now.
    const cameBack = session === 'in' && lastSession.current !== null && lastSession.current !== 'in'
    lastSession.current = session
    const choseProfile = last.current !== shown && followed.current !== shown && !cameBack, isStart = last.current === null
    if (last.current !== shown) followed.current = null
    last.current = shown
    if (activeProjectId && isProjectShown(shown, inCloud, activeProjectId)) { leftWithout.current = false; return }
    if (activeProjectId && !choseProfile) {
      const profile = profileOfProject(inCloud, activeProjectId)
      // Asked once: an answer that changes nothing is not a reason to ask again.
      if (followed.current === profile) return
      const follow = (): void => {
        followed.current = profile
        // Refused, the list stays as it was; the project is open all the same.
        void cloudApi.setActive(profile).catch(() => { if (followed.current === profile) followed.current = null })
      }
      if (profile !== 'local' || !unopenedProjects(projects, shown, inCloud).length) { follow(); return }
      const timer = setTimeout(follow, LINKED_WITHIN_MS)
      return () => clearTimeout(timer)
    }
    // Home, with no project, is a place of its own: only a profile that had none is left for the next one's first.
    // At the start it is no place yet, and what opens is of the profile, or none if it has none: left to the app, that
    // would be the first of all of them, and the profile would follow it.
    if (!choseProfile || (!activeProjectId && !(isStart ? shown !== 'all' : leftWithout.current))) return
    const first = shownProjects(projects, shown, inCloud)[0]?.id ?? null
    leftWithout.current = first === null
    setActiveProjectId(first)
  }, [enabled, session, shown, inCloud, projects, activeProjectId, isLoading, setActiveProjectId])
}
