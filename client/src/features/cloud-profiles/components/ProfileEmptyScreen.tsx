import { Suspense, lazy, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud, Laptop } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import { useDesktop } from '../../../hooks/useDesktop'
import { useCloud } from '../hooks/useCloud'
import { useShownProjects } from '../hooks/useShownProjects'
import { shownProfile } from '../lib/profile-projects'
import { openingDialog } from '../lib/opening-dialog'
import type { CloudProjectView } from '../lib/types'
import { openingState, useOpenAllWays } from './ProfileOpening'

const OpenProjectDialog = lazy(() => import('./OpenProjectDialog').then((module) => ({ default: module.OpenProjectDialog })))

/**
 * The middle of the window when no project is open because of the chosen profile: its projects are
 * not on this computer yet, or it has none. `otherwise`: there is no project for any other reason.
 */
export function ProfileEmptyScreen({ otherwise }: { otherwise: ReactNode }) {
  const { t } = useTranslation('cloudProfiles')
  const { setActiveProjectId } = useDesktop()
  const { projects, hidden, unopened } = useShownProjects()
  const shown = useCloud(shownProfile)
  const ways = useOpenAllWays()
  const [opening, setOpening] = useState<CloudProjectView | null>(null)
  if (projects.length || (!hidden.size && !unopened.length)) return otherwise
  const Icon = shown === 'local' ? Laptop : Cloud, empty = shown === 'local' ? 'projects.emptyLocal' as const : 'projects.empty' as const
  return (
    <div className="flex h-full min-h-[400px] flex-col items-center justify-center gap-6 px-8 text-center" data-testid="profile-empty-screen">
      <Icon className="h-8 w-8 text-muted-foreground" aria-hidden />
      <div className="space-y-2">
        <h2 className="text-headline">{t(unopened.length ? 'projects.notHere' : empty)}</h2>
        {!unopened.length && <p className="max-w-sm text-caption text-muted-foreground">{t(shown === 'local' ? 'projects.emptyLocalHint' : 'projects.emptyHint')}</p>}
      </div>
      {ways.length > 0 && (
        <div className="flex flex-col items-center gap-2">
          {ways.map(({ profile, words, opening }) => (
            <Button key={profile.id} variant={opening ? 'outline' : 'default'} size="sm" onClick={() => openingDialog.show(profile.id)} data-testid={`empty-open-all-${profile.id}`}>
              {opening && <RunStateGlyph state={openingState(opening)} className="mr-1.5" />}{words}
            </Button>
          ))}
        </div>
      )}
      {unopened.length > 0 && (
        <ul className="w-full max-w-sm divide-y divide-border">
          {unopened.map((project) => (
            <li key={project.id} className="flex items-center gap-3 py-2 text-left">
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">{project.name}</span>
              <Button variant="outline" size="sm" onClick={() => setOpening(project)}>{t('projects.openHere')}</Button>
            </li>
          ))}
        </ul>
      )}
      {opening && <Suspense fallback={null}><OpenProjectDialog project={opening} onClose={() => setOpening(null)} onOpened={setActiveProjectId} /></Suspense>}
    </div>
  )
}
