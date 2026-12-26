import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud } from 'lucide-react'
import { useDesktop } from '../../../hooks/useDesktop'
import { useCloud } from '../hooks/useCloud'
import { useShownProjects } from '../hooks/useShownProjects'
import { shownProfile } from '../lib/profile-projects'
import type { CloudProjectView, CloudView, ProfileView } from '../lib/types'
import { OpenAllRows } from './ProfileOpening'

const OpenProjectDialog = lazy(() => import('./OpenProjectDialog').then((module) => ({ default: module.OpenProjectDialog })))
const ShareProjectDialog = lazy(() => import('./ShareProjectDialog').then((module) => ({ default: module.ShareProjectDialog })))

/** The profile a project of this computer is in, where local ones are listed too: its name, or `''` while it cannot be opened. */
function profileBeside(cloud: CloudView, projectId: string): string | null {
  const project = shownProfile(cloud) === 'all' ? cloud.projects.find((item) => item.projectId === projectId) : undefined
  return project ? cloud.profiles.find(({ id }) => id === project.profileId)?.name ?? '' : null
}

/** Beside a project of a profile, where local ones are listed too. Nothing for a local one. */
export function CloudProjectMark({ projectId }: { projectId: string }) {
  const { t } = useTranslation('cloudProfiles')
  const profile = useCloud((cloud) => profileBeside(cloud, projectId))
  if (profile === null) return null
  const label = t('projects.inCloud', { profile: profile || t('profiles.locked') })
  return <span title={label} className="flex shrink-0 text-muted-foreground" data-testid={`project-cloud-${projectId}`}><Cloud className="h-3 w-3" aria-hidden /><span className="sr-only">{label}</span></span>
}

/**
 * What follows the projects of the sidebar: those of the profile that are not on this
 * computer, with the way to open them here one by one or all at once, or why the list is empty.
 */
export function ProfileProjectRows() {
  const { t } = useTranslation('cloudProfiles')
  const shown = useCloud(shownProfile)
  const profile = useCloud((cloud) => cloud.profiles.find(({ id }) => id === shown))
  const { setActiveProjectId } = useDesktop()
  const { projects, hidden, unopened } = useShownProjects()
  const [opening, setOpening] = useState<CloudProjectView | null>(null)
  const [sharing, setSharing] = useState<ProfileView | null>(null)
  const nothing = !projects.length && !unopened.length && (shown !== 'local' ? shown !== 'all' : hidden.size > 0)
  return (
    <>
      <OpenAllRows />
      {unopened.map((project) => (
        <button key={project.id} type="button" onClick={() => setOpening(project)} data-testid={`unopened-project-${project.id}`} title={t('projects.notHere')}
          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center"><Cloud className="h-4 w-4" aria-hidden /></span>
          <span className="min-w-0 flex-1 truncate text-xs">{project.name}</span>
          <span className="shrink-0 text-caption">{t('projects.openHere')}</span>
        </button>
      ))}
      {/* One this computer cannot open yet is not known to be empty. */}
      {nothing && profile?.name === null && <p className="px-2 py-1.5 text-caption text-muted-foreground" data-testid="profile-locked">{t('problem.no_key')}</p>}
      {nothing && profile?.name !== null && (
        <div className="space-y-1 px-2 py-1.5" data-testid="profile-empty">
          <p className="text-xs text-foreground">{t(shown === 'local' ? 'projects.emptyLocal' : 'projects.empty')}</p>
          <p className="text-caption text-muted-foreground">{t(shown === 'local' ? 'projects.emptyLocalHint' : 'projects.emptyHint')}</p>
          {profile && (
            <button type="button" onClick={() => setSharing(profile)} data-testid="profile-empty-action" className="rounded-control text-caption text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t('profiles.moveHere')}</button>
          )}
        </div>
      )}
      {opening && <Suspense fallback={null}><OpenProjectDialog project={opening} onClose={() => setOpening(null)} onOpened={setActiveProjectId} /></Suspense>}
      {sharing && <Suspense fallback={null}><ShareProjectDialog profile={sharing} onClose={() => setSharing(null)} onShared={setActiveProjectId} /></Suspense>}
    </>
  )
}
