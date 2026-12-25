// What will be true when it is done: the list agreeing leaves, one line each. A line opens to say how it will be shown
// and what it said before, and to be changed.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { SegmentedControl } from '../../../../components/ui/segmented-control'
import { asAgreed, ofCriterion, type CardCriterion } from '../../lib/intent-card'
import type { CriterionKind, SpecRecord } from '../../lib/spec-record'
import { Detail, Line, Part, QUIET } from './card-parts'
import { EditableText } from './EditableText'
import { freshest, type FreshParts } from './use-fresh-parts'
import type { IntentActs } from './use-intent-acts'

function Criterion({ criterion, record, acts, fresh, plain, readOnly }: { criterion: CardCriterion; record: SpecRecord; acts: IntentActs; fresh: FreshParts; plain: boolean; readOnly: boolean }) {
  const { t } = useTranslation('specPanel')
  const [open, setOpen] = useState(false)
  const id = criterion.id, parts = ofCriterion(id), [words, shown, kind] = parts
  // Not in the Intent yet: it changes with the answer that writes it.
  const isTaken = criterion.recommended !== undefined
  const editable = !readOnly && !isTaken
  const before = fresh.before(words) ?? criterion.before, shownBefore = fresh.before(shown), kindBefore = fresh.before(kind)
  const reworded = record.reading?.after?.criteria.includes(id) ?? false
  const label = isTaken ? criterion.text : t('intent.criterionLabel', { id })
  return (
    <Line testId="spec-intent-criterion" data-criterion-id={id} data-recommended={isTaken || undefined} text={criterion.text} label={label} open={open} plain={plain} fresh={freshest(fresh, parts)}
      note={isTaken ? t('card.fromRecommended') : reworded ? t('card.check.after') : undefined}
      onToggle={() => { parts.forEach(fresh.see); setOpen(!open) }} onText={editable ? (text) => acts.change({ criterion: id, text }) : undefined}>
      {before !== undefined && before !== criterion.text && <Detail>{t('card.before', { text: before })}</Detail>}
      {editable ? (
        <div className="flex min-w-0 items-baseline gap-1">
          <span className="shrink-0 text-body text-muted-foreground" aria-hidden>{t('card.shownLabel')}</span>
          <EditableText value={criterion.shown ?? ''} onCommit={(shown) => acts.change({ criterion: id, shown })} label={t('card.shownOf', { id })} placeholder={t('card.shownPlaceholder')} multiline={false} className="min-w-0 flex-1 px-1 py-0.5" testId="spec-intent-shown" />
        </div>
      ) : criterion.shown && <Detail>{t('card.shown', { how: criterion.shown })}</Detail>}
      {shownBefore && <Detail>{t('card.before', { text: shownBefore })}</Detail>}
      {editable && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <SegmentedControl<CriterionKind> value={criterion.kind} onChange={(kind) => { if (kind !== criterion.kind) acts.change({ criterion: id, kind }) }} label={t('intent.kindLabel', { id })}
            options={[{ value: 'checkable', label: t('criteria.kind.checkable') }, { value: 'judgement', label: t('criteria.kind.judgement') }]} />
          <button type="button" onClick={() => acts.change({ criterion: id, remove: true })} data-testid="spec-intent-remove" className={QUIET}><X className="h-3 w-3" aria-hidden />{t('intent.removeCriterion', { id })}</button>
        </div>
      )}
      {kindBefore && <Detail>{t('card.before', { text: t(`criteria.kind.${kindBefore}`) })}</Detail>}
    </Line>
  )
}

export function CardCriteria({ record, acts, fresh, small = false, readOnly = false }: { record: SpecRecord; acts: IntentActs; fresh: FreshParts; small?: boolean; readOnly?: boolean }) {
  const { t } = useTranslation('specPanel')
  const [adding, setAdding] = useState(false)
  const criteria = asAgreed(record)
  // What they wrote stays in its field until it is one of the list.
  useEffect(() => setAdding(false), [criteria.length])
  if (readOnly && !criteria.length) return null
  // What is missing is asked for in the place it goes.
  const writing = !readOnly && (adding || !criteria.length)
  const list = (
    <>
      <ul className="-ml-1 min-w-0">{criteria.map((criterion) => <Criterion key={criterion.id} criterion={criterion} record={record} acts={acts} fresh={fresh} plain={small} readOnly={readOnly} />)}</ul>
      {writing && <EditableText key={criteria.length} value="" onCommit={(text) => { if (text) acts.change({ text }) }} label={t('intent.addCriterion')} placeholder={t('intent.placeholder.criterion')} multiline={false} autoFocus={adding} onLeave={() => setAdding(false)} className="mt-0.5 max-w-[90ch] border-dashed border-border" testId="spec-intent-add-criterion" />}
    </>
  )
  if (small) return <div data-testid="spec-intent-criteria">{list}</div>
  return (
    <Part title={t('card.criteria')} testId="spec-intent-criteria"
      action={!readOnly && !writing && <button type="button" onClick={() => setAdding(true)} data-testid="spec-intent-add" className={QUIET}><Plus className="h-3 w-3" aria-hidden />{t('intent.addCriterion')}</button>}>
      {list}
    </Part>
  )
}
