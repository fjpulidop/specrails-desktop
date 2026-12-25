// What will be true when it is done: the list agreeing leaves, one line each. A line opens to say how it will be shown
// and what it said before, and to be changed.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { SegmentedControl } from '../../../../components/ui/segmented-control'
import { ADD, fieldOf, isAdded } from '../../lib/card-drafts'
import { asAgreed, ofCriterion, type CardCriterion } from '../../lib/intent-card'
import type { CriterionKind, SpecRecord } from '../../lib/spec-record'
import { Detail, Line, Part, QUIET } from './card-parts'
import { EditableText } from './EditableText'
import { freshest, type FreshParts } from './use-fresh-parts'
import { useActs } from './use-intent-acts'

function Criterion({ criterion, record, fresh, plain, readOnly }: { criterion: CardCriterion; record: SpecRecord; fresh: FreshParts; plain: boolean; readOnly: boolean }) {
  const { t } = useTranslation('specPanel')
  const { change, drafts } = useActs()
  const [opened, setOpened] = useState(false)
  const id = criterion.id, parts = ofCriterion(id), [words, shown, kind] = parts, field = fieldOf.criterion(id), how = fieldOf.shown(id)
  // What they have typed in it stays in sight until it is part of it.
  const open = opened || drafts.fields.has(field) || drafts.fields.has(how)
  // Not in the Intent yet: it changes with the answer that writes it.
  const isTaken = criterion.recommended !== undefined
  const editable = !readOnly && !isTaken
  const before = fresh.before(words) ?? criterion.before, shownBefore = fresh.before(shown), kindBefore = fresh.before(kind)
  const reworded = record.reading?.after?.criteria.includes(id) ?? false
  const label = isTaken ? criterion.text : t('intent.criterionLabel', { id })
  return (
    <Line testId="spec-intent-criterion" data-criterion-id={id} data-recommended={isTaken || undefined} text={criterion.text} label={label} open={open} plain={plain} fresh={freshest(fresh, parts)} own={fresh.isOwn(parts)}
      note={isTaken ? t('card.fromRecommended') : reworded ? t('card.check.after') : undefined}
      onToggle={() => { parts.forEach(fresh.see); setOpened(!open) }} field={editable ? field : undefined}>
      {before !== undefined && before !== criterion.text && <Detail>{t('card.before', { text: before })}</Detail>}
      {editable ? (
        <div className="flex min-w-0 items-baseline gap-1">
          <span className="shrink-0 text-body text-muted-foreground" aria-hidden>{t('card.shownLabel')}</span>
          <EditableText field={how} value={criterion.shown ?? ''} label={t('card.shownOf', { id })} about={criterion.text} placeholder={t('card.shownPlaceholder')} multiline={false} className="px-1 py-0.5" testId="spec-intent-shown" />
        </div>
      ) : criterion.shown && <Detail>{t('card.shown', { how: criterion.shown })}</Detail>}
      {shownBefore && <Detail>{t('card.before', { text: shownBefore })}</Detail>}
      {editable && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <SegmentedControl<CriterionKind> value={criterion.kind} onChange={(kind) => { if (kind !== criterion.kind) change({ criterion: id, kind }) }} label={t('intent.kindLabel', { id })}
            options={[{ value: 'checkable', label: t('criteria.kind.checkable') }, { value: 'judgement', label: t('criteria.kind.judgement') }]} />
          <button type="button" onClick={() => change({ criterion: id, remove: true })} data-testid="spec-intent-remove" className={QUIET}><X className="h-3 w-3" aria-hidden />{t('intent.removeCriterion', { id })}</button>
        </div>
      )}
      {kindBefore && <Detail>{t('card.before', { text: t(`criteria.kind.${kindBefore}`) })}</Detail>}
    </Line>
  )
}

export function CardCriteria({ record, fresh, small = false, readOnly = false }: { record: SpecRecord; fresh: FreshParts; small?: boolean; readOnly?: boolean }) {
  const { t } = useTranslation('specPanel')
  const { fields } = useActs().drafts
  const [adding, setAdding] = useState(false)
  const criteria = asAgreed(record)
  if (readOnly && !criteria.length) return null
  // What is missing is asked for in the place it goes.
  const writing = !readOnly && (adding || !criteria.length || fields.has(ADD))
  const words = { value: '', label: t('intent.addCriterion'), placeholder: t('intent.placeholder.criterion'), multiline: false, className: 'mt-0.5 max-w-[90ch] border-dashed border-border' }
  return (
    <Part title={t('card.criteria')} bare={small} testId="spec-intent-criteria"
      action={!readOnly && !writing && <button type="button" onClick={() => setAdding(true)} data-testid="spec-intent-add" data-writes={ADD} className={QUIET}><Plus className="h-3 w-3" aria-hidden />{t('intent.addCriterion')}</button>}>
      <ul className="-ml-1 min-w-0">{criteria.map((criterion) => <Criterion key={criterion.id} criterion={criterion} record={record} fresh={fresh} plain={small} readOnly={readOnly} />)}</ul>
      {/* What they wrote has a row of its own until it is one of the list, so that the field is free for the next. */}
      {[...fields.keys()].filter(isAdded).map((field) => <EditableText key={field} field={field} {...words} testId="spec-intent-added" />)}
      {writing && <EditableText field={ADD} {...words} autoFocus={adding} onLeave={() => setAdding(false)} testId="spec-intent-add-criterion" />}
    </Part>
  )
}
