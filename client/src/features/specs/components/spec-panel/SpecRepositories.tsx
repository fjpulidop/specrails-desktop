/**
 * The repositories a Spec is built in. In a project with several, the agent names the ones the
 * work changes while defining it; the person sees them here and corrects them until the work
 * starts (then its checkouts are cut, and they only read). A project with one repository has
 * nothing to choose: the line is not shown.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { useDesktop } from '../../../../hooks/useDesktop'
import { cn } from '../../../../lib/utils'
import { projectRepositories, type ProjectRepository } from '../../../projects/lib/project-repositories'
import { specApi } from '../../lib/spec-record-api'
import type { SpecRecord } from '../../lib/spec-record'
import { Since } from '../intent-card/card-parts'
import type { FreshParts } from '../intent-card/use-fresh-parts'
import type { IntentActs } from '../intent-card/use-intent-acts'
import { useSpecAction } from './spec-actions'

const CHIP = 'inline-flex h-6 shrink-0 items-center gap-1 rounded-control border border-border px-1.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:bg-muted aria-pressed:text-foreground'

/** The repositories of a project a Spec can be built in: its Git ones (a context folder holds no work of its own). */
export function useBuildableRepositories(projectId: string): ProjectRepository[] {
  const { projects } = useDesktop()
  const project = projects.find((item) => item.id === projectId)
  return useMemo(() => projectRepositories(project).filter((repository) => repository.kind === 'git'), [project])
}

/** Nothing of the project is in Git: a Spec can be defined and saved in it, and not built. */
export function useNeedsGit(projectId: string): boolean {
  const { projects } = useDesktop()
  const project = projects.find((item) => item.id === projectId)
  return useMemo(() => !!project && projectRepositories(project).every((repository) => repository.kind !== 'git'), [project])
}

/** `card`: what they do on the card of an Intent, and what is new on it. There, choosing them is one more change of theirs. */
export function SpecRepositories({ projectId, record, readOnly = false, onChanged, card }: { projectId: string; record: SpecRecord; readOnly?: boolean; onChanged?: () => void; card?: { acts: IntentActs; fresh: FreshParts } }) {
  const { t } = useTranslation('specPanel')
  const repositories = useBuildableRepositories(projectId)
  const own = useSpecAction(onChanged), { busy } = card?.acts ?? own
  const named = record.repositoryIds ?? []
  const editable = !readOnly && (record.state === 'intent' || record.state === 'saved')
  if (repositories.length <= 1 || (!editable && !named.length)) return null
  const nameOf = (id: string): string => repositories.find((repository) => repository.id === id)?.name ?? id
  const choose = (next: string[]): void => { if (card) card.acts.change({ repositories: next }); else void own.run('repositories', () => specApi.repositories(projectId, record.id, next)) }
  return (
    <div className="min-w-0" data-testid="spec-repositories" data-named={named.length}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-label text-muted-foreground">{t('repositories.label')}</span>
        {editable && <span className="text-caption text-muted-foreground">{t('repositories.hint')}</span>}
      </div>
      {editable ? (
        <div className="mt-1 flex flex-wrap gap-1.5">
          {repositories.map((repository) => {
            const on = named.includes(repository.id)
            return (
              <button key={repository.id} type="button" aria-pressed={on} title={repository.path} data-testid="spec-repository"
                // The last one stays: a Spec is built somewhere.
                disabled={busy !== null || (on && named.length === 1)}
                onClick={() => choose(on ? named.filter((id) => id !== repository.id) : [...named, repository.id])}
                className={CHIP}>
                {on && <Check className="h-3 w-3" aria-hidden />}{repository.name}
              </button>
            )
          })}
        </div>
      ) : (
        <p className="mt-0.5 break-words text-body text-foreground">{named.map(nameOf).join(', ')}</p>
      )}
      {editable && !named.length && <p className={cn('mt-1 text-caption text-destructive')} data-testid="spec-repositories-none">{t('repositories.none')}</p>}
      {card && <Since part="repositories" fresh={card.fresh} said={(ids) => t('card.before', { text: ids.split('\n').map(nameOf).join(', ') })} />}
    </div>
  )
}
