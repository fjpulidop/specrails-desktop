import { useTranslation } from 'react-i18next'
import { cn } from '../../../../lib/utils'
import { asAgreed } from '../../lib/intent-card'
import type { RestOfPlan, SpecRecord } from '../../lib/spec-record'
import { specApi } from '../../lib/spec-record-api'
import { specStandingStore } from '../../lib/spec-standing-store'
import { useSpecAction } from '../spec-panel/spec-actions'
import { GAP, Part, Since } from './card-parts'
import { StateAction } from './CardState'
import type { FreshParts } from './use-fresh-parts'

/** How the person will see it working. */
export function CardSeeing({ record, fresh }: { record: SpecRecord; fresh: FreshParts }) {
  const { t } = useTranslation('specPanel')
  const { seeing } = asAgreed(record)
  return seeing ? <div className="min-w-0"><p className="max-w-[110ch] break-words text-body text-foreground" data-testid="spec-intent-seeing">{t('card.seeing', { how: seeing })}</p><Since part="seeing" fresh={fresh} /></div> : null
}

/** Of a step that cannot say everything yet: what its last criteria wait for. */
export function CardCompletes({ record, fresh }: { record: SpecRecord; fresh: FreshParts }) {
  const { t } = useTranslation('specPanel')
  return record.completes ? <div className="min-w-0"><p className="max-w-[90ch] break-words text-body text-muted-foreground" data-testid="spec-intent-completes">{t('card.step.waits', { text: record.completes })}</p><Since part="completes" fresh={fresh} /></div> : null
}

/** The press, in words of theirs: it is said in the mission as what they asked for. */
const askedFor = (words: string, later: readonly string[]): string => later.length === 1 ? `${words} ${later[0]}` : [words, ...later.map((line, at) => `${at + 1}. ${line}`)].join('\n')
/**
 * What the person has asked for and is not in this one: it is done after it. One press has its agent define it too, as the
 * next steps of a plan; what they do on this one meanwhile, their yes included, holds. `rest`: whether it can be asked for,
 * and how it goes.
 */
export function CardLater({ projectId, record, rest, fresh, readOnly = false }: { projectId: string; record: SpecRecord; rest: RestOfPlan | undefined; fresh: FreshParts; readOnly?: boolean }) {
  const { t, i18n } = useTranslation('specPanel'), { busy, run } = useSpecAction(), { later } = record
  if (!later?.length) return null
  const ask = (): void => void run('define-later', async () => specStandingStore.apply(projectId, record.id, await specApi.defineLater(projectId, record.id, { text: askedFor(t('card.laterAsked'), later), language: i18n.language })))
  const how = rest?.state === 'writing' ? t('card.laterWriting') : rest?.state !== 'failed' ? '' : rest.why === 'stopped' ? t('card.laterStopped') : rest.why === 'unfinished' || !rest.why ? t('card.laterUnfinished') : `${t('card.laterNotWritten')} ${t(`card.state.why.${rest.why}`)}`
  return (
    <Part title={t('card.later')} testId="spec-intent-later">
      <ul className="max-w-[90ch] list-disc space-y-0.5 pl-5 text-body text-foreground">{later.map((line) => <li key={line} className="break-words">{line}</li>)}</ul>
      <Since part="later" fresh={fresh} />
      {rest && (
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 pl-5 text-body text-muted-foreground" data-testid="spec-intent-rest" data-state={rest.state}>
          <span role="status" className={cn('min-w-0 break-words', !how && 'sr-only')}>{how}</span>
          {!readOnly && rest.state !== 'writing' && <StateAction busy={busy !== null} label={t('card.defineLater')} testId="spec-intent-define-later" onClick={ask} />}
        </div>
      )}
    </Part>
  )
}

/** Their own folder and what a build starts from are not the same: in one line, before they take one for the other. `nameOf`: the name of a repository, where the project has several. */
export function CardBase({ record, nameOf }: { record: SpecRecord; nameOf: (repositoryId: string) => string | undefined }) {
  const { t } = useTranslation('specPanel')
  const lines = (record.found?.base ?? []).flatMap(({ repositoryId, ref, behind, ahead }) => [
    ...(behind ? [{ repositoryId, text: t('card.base.behind', { count: behind, ref }) }] : []), ...(ahead ? [{ repositoryId, text: t('card.base.ahead', { count: ahead, ref }) }] : []),
  ])
  if (!lines.length) return null
  return (
    <div className="mt-0.5 pl-5" data-testid="spec-intent-base">
      {lines.map(({ repositoryId, text }) => { const name = nameOf(repositoryId); return <p key={text} className="max-w-[90ch] break-words text-body text-muted-foreground">{name && <><span className="font-medium">{name}</span>{GAP}</>}{text}</p> })}
    </div>
  )
}
