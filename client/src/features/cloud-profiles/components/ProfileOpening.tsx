import { lazy, Suspense, useEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderDown } from 'lucide-react'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import { useDesktop } from '../../../hooks/useDesktop'
import { useCloud } from '../hooks/useCloud'
import { useShownProjects } from '../hooks/useShownProjects'
import { openingWords, profileName } from '../lib/cloud-words'
import { openingDialog } from '../lib/opening-dialog'
import { profilesToOpen, shownProfile } from '../lib/profile-projects'
import type { OpeningView, ProfileView } from '../lib/types'

const OpenProfileDialog = lazy(() => import('./OpenProfileDialog').then((module) => ({ default: module.OpenProfileDialog })))

/** The state of the whole list as a lamp of the app. Something left is for the person to look at. */
export const openingState = ({ running, items }: OpeningView) => running ? 'working' as const : items.every(({ state }) => state === 'opened') ? 'done' as const : 'needs-input' as const

interface Way { profile: ProfileView; words: string; /** Its list, when it is being opened or was a moment ago: the way back to it. */ opening: OpeningView | null }
/** The ways to open a profile whole among what is shown here, and the way back to the one that is being opened, whatever is shown. */
export function useOpenAllWays(): Way[] {
  const { t } = useTranslation('cloudProfiles')
  const profiles = useCloud((cloud) => cloud.profiles), opening = useCloud((cloud) => cloud.opening), shown = useCloud(shownProfile)
  const { unopened } = useShownProjects()
  const current = opening && profiles.find(({ id }) => id === opening.profileId)
  return [
    ...(current ? [{ profile: current, words: openingWords(t, opening, profileName(t, current)), opening }] : []),
    ...profilesToOpen(profiles, unopened).filter((profile) => profile !== current).map((profile) => ({ profile, words: shown === 'all' ? t('openAll.actionOf', { profile: profileName(t, profile) }) : t('openAll.action'), opening: null })),
  ]
}

/** In the sidebar, with the projects that are not on this computer. */
export function OpenAllRows() {
  return useOpenAllWays().map(({ profile, words, opening }) => (
    <button key={profile.id} type="button" onClick={() => openingDialog.show(profile.id)} data-testid={`open-all-${profile.id}`} title={words}
      className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">{opening ? <RunStateGlyph state={openingState(opening)} /> : <FolderDown className="h-4 w-4" aria-hidden />}</span>
      <span className="min-w-0 flex-1 truncate text-xs">{words}</span>
    </button>
  ))
}

/**
 * With nothing of what is shown on this computer, the first project that arrives is where the person goes.
 * With one open, or a list to choose from, they stay where they are.
 */
function useFirstOpenedProject(): void {
  const { projects, activeProjectId, setActiveProjectId, isLoading } = useDesktop()
  const nothingHere = useShownProjects().projects.length === 0
  const opening = useCloud((cloud) => cloud.opening), inCloud = useCloud((cloud) => cloud.projects)
  const wasRunning = useRef(false)
  /** The profile whose first project the person waits for. */
  const waitsFor = useRef<string | null>(null)
  useEffect(() => {
    // Before the projects are read, none is here.
    if (isLoading) return
    const running = opening?.running ?? false
    if (running && !wasRunning.current && nothingHere) waitsFor.current = opening!.profileId
    wasRunning.current = running
    if (activeProjectId) waitsFor.current = null
    if (waitsFor.current === null) return
    // Of a list closed half-way, the one that was on its way still arrives.
    const first = projects.find(({ id }) => opening ? opening.items.some(({ projectId }) => projectId === id) : inCloud.some((project) => project.projectId === id && project.profileId === waitsFor.current))
    if (first) setActiveProjectId(first.id)
  }, [opening, inCloud, projects, activeProjectId, nothingHere, isLoading, setActiveProjectId])
}

/** Once per main window, where the profile menu is. */
export function ProfileOpeningHost() {
  const id = useSyncExternalStore(openingDialog.subscribe, openingDialog.get, openingDialog.get)
  const profile = useCloud((cloud) => cloud.profiles.find((item) => item.id === id))
  useFirstOpenedProject()
  return profile ? <Suspense fallback={null}><OpenProfileDialog profile={profile} onClose={openingDialog.close} /></Suspense> : null
}
