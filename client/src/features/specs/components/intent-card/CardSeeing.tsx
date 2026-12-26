import { useTranslation } from 'react-i18next'
import { asAgreed } from '../../lib/intent-card'
import type { SpecRecord } from '../../lib/spec-record'
import { GAP, Part, Since } from './card-parts'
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

/** What the person has asked for and is not in this one: it is done after it. */
export function CardLater({ record, fresh }: { record: SpecRecord; fresh: FreshParts }) {
  const { t } = useTranslation('specPanel')
  if (!record.later?.length) return null
  return (
    <Part title={t('card.later')} testId="spec-intent-later">
      <ul className="max-w-[90ch] list-disc space-y-0.5 pl-5 text-body text-foreground">{record.later.map((line) => <li key={line} className="break-words">{line}</li>)}</ul>
      <Since part="later" fresh={fresh} />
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
