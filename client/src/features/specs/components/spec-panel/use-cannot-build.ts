import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { BareRepository, SpecStanding } from '../../lib/spec-record'
import { SpecRefusal, specApi } from '../../lib/spec-record-api'
import type { Off } from '../intent-card/CardGesture'
import { useSpecAction } from './spec-actions'
import { useNeedsGit } from './SpecRepositories'

/** Where several Specs would be built and nobody has committed anything, each repository once. */
export const bareRepositories = (standings: ReadonlyMap<number, SpecStanding>): BareRepository[] =>
  [...new Map([...standings.values()].flatMap(({ noCommits }) => noCommits ?? []).map((repository) => [repository.id, repository])).values()]

/**
 * Why nothing can be built here yet, before they press: the project is not in Git, or nobody has committed anything in
 * `bare`, where it would be built. The first commit is made from here. `refresh`: reads those repositories again.
 */
export function useCannotBuild(projectId: string, bare: readonly BareRepository[], refresh: () => void | Promise<unknown>): Off | undefined {
  const { t } = useTranslation('specPanel')
  const needsGit = useNeedsGit(projectId), again = useRef(refresh)
  again.current = refresh
  const { busy, run } = useSpecAction(async () => { await again.current() })
  const waits = bare.length > 0
  // They may commit somewhere else, and come back.
  useEffect(() => {
    if (!waits) return
    const look = (): void => { void again.current() }
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [waits])
  if (needsGit) return { why: t('card.off.needsGit') }
  if (!waits) return undefined
  const hasFiles = bare.some((repository) => repository.hasFiles)
  const commit = async (): Promise<void> => {
    for (const { id } of bare) {
      try { await specApi.firstCommit(projectId, id) } catch (error) {
        // Somebody did it meanwhile.
        if (!(error instanceof SpecRefusal) || error.code !== 'repository_has_commits') throw error
      }
    }
  }
  return {
    why: [t('card.off.noCommits', { names: bare.map(({ name }) => name).join(', ') }), ...(hasFiles ? [t('card.off.leftOut')] : [])].join(' '),
    fix: { label: t(hasFiles ? 'card.off.commitEmpty' : 'card.off.commit'), busy: busy !== null, do: () => void run('first-commit', commit) },
  }
}
