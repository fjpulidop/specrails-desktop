import { useTranslation } from 'react-i18next'
import type { SpecRecord } from '../../lib/spec-record'
import { Since } from './card-parts'
import { CardSketch } from './CardSketch'
import type { FreshParts } from './use-fresh-parts'

/** How the person will see it working, in words and, when how it looks is part of it, drawn. */
export function CardSeeing({ projectId, record, fresh }: { projectId: string; record: SpecRecord; fresh: FreshParts }) {
  const { t } = useTranslation('specPanel')
  return (
    <>
      {record.seeing && <div className="min-w-0"><p className="max-w-[110ch] break-words text-body text-foreground" data-testid="spec-intent-seeing">{t('card.seeing', { how: record.seeing })}</p><Since part="seeing" fresh={fresh} /></div>}
      {record.sketch && <CardSketch projectId={projectId} specId={record.id} sketch={record.sketch} fresh={fresh} />}
    </>
  )
}

/** Of a step that cannot say everything yet: what its last criteria wait for. */
export function CardCompletes({ record, fresh }: { record: SpecRecord; fresh: FreshParts }) {
  const { t } = useTranslation('specPanel')
  return record.completes ? <div className="min-w-0"><p className="max-w-[90ch] break-words text-body text-muted-foreground" data-testid="spec-intent-completes">{t('card.step.waits', { text: record.completes })}</p><Since part="completes" fresh={fresh} /></div> : null
}
