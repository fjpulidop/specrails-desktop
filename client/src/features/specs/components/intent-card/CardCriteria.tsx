// What will be true when it is done: the list agreeing leaves, one line each. A line opens to say how it will be shown
// and what it said before, and to be changed. What an answer makes of it is right under its question.

import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { SegmentedControl } from '../../../../components/ui/segmented-control'
import { ADD, fieldOf, isAdded } from '../../lib/card-drafts'
import { answeredIn, asAgreed, ofCriterion, takenOut, type AskedQuestion, type CardCriterion } from '../../lib/intent-card'
import type { CriterionKind, SpecQuestion, SpecRecord } from '../../lib/spec-record'
import { Detail, Fold, Line, Part, QUIET } from './card-parts'
import { EditableText } from './EditableText'
import { freshest, type FreshParts } from './use-fresh-parts'
import { useActs } from './use-intent-acts'

/** `isUnderAnswer`: right under the question whose answer writes it, that needs no saying. */
function Criterion({ criterion, record, fresh, plain, readOnly, isUnderAnswer = false }: { criterion: CardCriterion; record: SpecRecord; fresh: FreshParts; plain: boolean; readOnly: boolean; isUnderAnswer?: boolean }) {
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
      note={isTaken && !isUnderAnswer ? t('card.fromRecommended') : undefined}
      onToggle={() => { parts.forEach(fresh.see); setOpened(!open) }} field={editable ? field : undefined}>
      {before !== undefined && before !== criterion.text && <Detail>{t('card.before', { text: before })}</Detail>}
      {reworded && !isTaken && <Detail>{t('card.check.after')}</Detail>}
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

/** What goes with a choice: in words when it is one thing, and how many until they open it when they are more. */
export function TakenOut({ texts }: { texts: readonly string[] }) {
  const { t } = useTranslation('specPanel')
  const [open, setOpen] = useState(false), id = useId()
  if (!texts.length) return null
  return (
    <div className="min-w-0" data-testid="spec-intent-taken-out">
      {texts.length === 1 ? <Detail>{t('card.takesOut', { text: texts[0] })}</Detail>
        : <Fold label={t('card.takesOutMany', { count: texts.length })} open={open} onToggle={() => setOpen(!open)} controls={id} />}
      {open && texts.length > 1 && <ul id={id} className="list-disc space-y-0.5 pl-8 text-body text-muted-foreground">{texts.map((text) => <li key={text} className="break-words">{text}</li>)}</ul>}
    </div>
  )
}
/** What the answer that stands makes of the Intent, under its question: the criteria it writes or says otherwise, and what goes with it. */
export function ComesOfIt({ question, record, fresh, readOnly = false }: { question: SpecQuestion; record: SpecRecord; fresh: FreshParts; readOnly?: boolean }) {
  const criteria = asAgreed(record).criteria.filter((criterion) => answeredIn(record, criterion) === question.question), gone = takenOut(record, question)
  if (!criteria.length && !gone.length) return null
  return (
    <div className="min-w-0" data-testid="spec-intent-comes">
      {criteria.length > 0 && <ul className="-ml-1 min-w-0">{criteria.map((criterion) => <Criterion key={criterion.id} criterion={criterion} record={record} fresh={fresh} plain readOnly={readOnly} isUnderAnswer />)}</ul>}
      <TakenOut texts={gone} />
    </div>
  )
}

/** `answered`: the questions that show what their answers write right under them. */
export function CardCriteria({ record, fresh, answered = [], small = false, readOnly = false }: { record: SpecRecord; fresh: FreshParts; answered?: readonly AskedQuestion[]; small?: boolean; readOnly?: boolean }) {
  const { t } = useTranslation('specPanel')
  const { fields } = useActs().drafts
  const [adding, setAdding] = useState(false)
  const all = asAgreed(record).criteria, criteria = all.filter((criterion) => { const by = answeredIn(record, criterion); return by === undefined || !answered.some(({ question }) => question.question === by) })
  if (readOnly && !criteria.length) return null
  // What is missing is asked for in the place it goes.
  const writing = !readOnly && (adding || !all.length || fields.has(ADD))
  const words = { value: '', label: t('intent.addCriterion'), placeholder: t('intent.placeholder.criterion'), multiline: false, className: 'mt-0.5 max-w-[90ch] border-dashed border-border' }
  return (
    <Part title={t('card.criteria')} bare={small} testId="spec-intent-criteria"
      action={!readOnly && !writing && <button type="button" onClick={() => setAdding(true)} data-testid="spec-intent-add" data-writes={ADD} className={QUIET}><Plus className="h-3 w-3" aria-hidden />{t('intent.addCriterion')}</button>}>
      <ul className="-ml-1 min-w-0 empty:hidden">{criteria.map((criterion) => <Criterion key={criterion.id} criterion={criterion} record={record} fresh={fresh} plain={small} readOnly={readOnly} />)}</ul>
      {/* What they wrote has a row of its own until it is one of the list, so that the field is free for the next. */}
      {[...fields.keys()].filter(isAdded).map((field) => <EditableText key={field} field={field} {...words} testId="spec-intent-added" />)}
      {writing && <EditableText field={ADD} {...words} autoFocus={adding} onLeave={() => setAdding(false)} testId="spec-intent-add-criterion" />}
    </Part>
  )
}
