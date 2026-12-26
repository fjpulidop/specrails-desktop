// What does not have to be read before agreeing, one word each until somebody opens it: why it is worth doing, what is
// left out, what has to be respected, what was found in the project, and what Auto Check settled.

import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../lib/utils'
import { valueOf } from '../../lib/card-drafts'
import { openMarks, type ReaderMark, type SpecCriterion, type SpecFound, type SpecRecord } from '../../lib/spec-record'
import { specApi } from '../../lib/spec-record-api'
import { AutoCheckReport } from '../spec-panel/AutoCheckReport'
import { CHOICE, Detail, Fold, QUIET } from './card-parts'
import { EditableText } from './EditableText'
import type { Fresh, FreshParts } from './use-fresh-parts'
import { useOpened } from './use-go-to'
import { useActs } from './use-intent-acts'

/** Where the work starts and how it works today, as the agent that defined it saw it. */
function FoundDetail({ found }: { found: SpecFound }) {
  const { t } = useTranslation('specPanel')
  const block = (title: string, body: ReactNode): ReactNode => <div className="min-w-0"><p className="text-label text-muted-foreground">{title}</p>{body}</div>
  const list = (items: string[], mono = false): ReactNode => <ul className={cn('mt-0.5 space-y-0.5 break-words text-foreground', mono ? 'font-mono text-caption' : 'text-body')}>{items.map((item) => <li key={item}>{item}</li>)}</ul>
  return (
    <div className="grid min-w-0 gap-2" data-testid="spec-found">
      {found.today && block(t('card.foundParts.today'), <p className="mt-0.5 whitespace-pre-wrap break-words text-body text-foreground">{found.today}</p>)}
      {found.places.length > 0 && block(t('card.foundParts.places'), (
        <ul className="mt-0.5 space-y-0.5">
          {found.places.map((place) => <li key={`${place.repositoryId ?? ''}:${place.path}:${place.symbol ?? ''}`} className="min-w-0 break-words text-body text-foreground"><span className="break-all font-mono text-caption">{place.path}{place.symbol ? ` · ${place.symbol}` : ''}</span>{place.why && <span className="text-muted-foreground"> {place.why}</span>}</li>)}
        </ul>
      ))}
      {!!found.reuse?.length && block(t('card.foundParts.reuse'), list(found.reuse))}
      {!!found.commands?.length && block(t('card.foundParts.commands'), list(found.commands, true))}
      {!!found.discarded?.length && block(t('card.foundParts.discarded'), list(found.discarded))}
    </div>
  )
}

/** How a mark was settled, and where the answer was. */
function settledText(t: (key: string, options?: Record<string, unknown>) => string, mark: ReaderMark, record: SpecRecord): string {
  if (mark.settled?.by === 'builder') return t('card.check.toBuilder')
  if (mark.settled?.text) return mark.settled.where && mark.settled.where !== 'conversation' ? `${mark.settled.text} (${mark.settled.where})` : mark.settled.text
  const part = mark.answeredBy && (record.criteria.find((item) => item.id === mark.answeredBy)?.text ?? record.decisions.find((item) => item.id === mark.answeredBy)?.text)
  return part ? t('card.check.with', { text: part }) : t(mark.state === 'dismissed' ? 'card.check.left' : 'card.check.reworded')
}

/** One thing the reader marked: how it was settled, or, while it is open, what it suggests. `children`: what can be done with it. */
function Mark({ mark, record, children }: { mark: ReaderMark; record: SpecRecord; children?: ReactNode }) {
  const { t } = useTranslation('specPanel')
  const isOpen = mark.state === 'open', on = markedCriterion(record, mark)
  return (
    <li data-testid="spec-mark" data-mark-id={mark.id} data-state={mark.state} className="min-w-0 py-1.5">
      <p className="break-words text-body text-foreground">{mark.text}</p>
      {on && isOpen && <Detail>{t('card.check.about', { text: on.text })}</Detail>}
      {!isOpen && <Detail>{settledText(t, mark, record)}</Detail>}
      {isOpen && mark.suggestion && <Detail>{t('card.check.suggests', { text: mark.suggestion })}</Detail>}
      {isOpen && children && <div className="mt-1 flex flex-wrap items-center gap-1.5">{children}</div>}
    </li>
  )
}
const markedCriterion = (record: SpecRecord, mark: ReaderMark): SpecCriterion | undefined => record.criteria.find((criterion) => criterion.id === mark.criterionId)

/** What Auto Check marked, what is open first, and how each was settled. */
function Marks({ record, actions }: { record: SpecRecord; actions?: (mark: ReaderMark) => ReactNode }) {
  const marks = [...openMarks(record), ...record.marks.filter((mark) => mark.state !== 'open')]
  return marks.length ? <ul className="-my-1.5 divide-y divide-border/50">{marks.map((mark) => <Mark key={mark.id} mark={mark} record={record}>{actions?.(mark)}</Mark>)}</ul> : null
}

/** The marks of an Intent, with what the person can do about the ones that are open, and what the whole Auto Check did. */
function CheckDetail({ record, projectId, readOnly }: { record: SpecRecord; projectId: string; readOnly: boolean }) {
  const { t } = useTranslation('specPanel')
  const acts = useActs()
  const [asked, setAsked] = useState<readonly string[]>([])
  const ask = (id: string): void => { void acts.act(`ask:${id}`, () => specApi.askAgent(projectId, record.id, { mark: id })).then((done) => { if (done) setAsked((list) => [...list, id]) }) }
  const use = (mark: ReaderMark): void => { const on = markedCriterion(record, mark); acts.change(on ? { criterion: on.id, text: mark.suggestion!, answers: [mark.id] } : { text: mark.suggestion!, answers: [mark.id] }) }
  const actions = (mark: ReaderMark): ReactNode => (
    <>
      {mark.suggestion && <button type="button" onClick={() => use(mark)} data-testid="spec-mark-apply" className={CHOICE}>{t('card.useIt')}</button>}
      <button type="button" onClick={() => void acts.act(`dismiss:${mark.id}`, () => specApi.dismissMark(projectId, record.id, mark.id))} data-testid="spec-mark-dismiss" className={mark.suggestion ? QUIET : CHOICE}>{t('card.fine')}</button>
      {record.conversationId && (asked.includes(mark.id)
        ? <span role="status" className="px-1.5 text-label text-muted-foreground">{t('card.sent')}</span>
        : <button type="button" onClick={() => ask(mark.id)} data-testid="spec-mark-ask" className={QUIET}>{t('card.sortItOut')}</button>)}
    </>
  )
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Detail>{t('card.check.what')}</Detail>
      <Marks record={record} actions={readOnly ? undefined : actions} />
      {record.autoCheck && record.autoCheck.state !== 'running' && <AutoCheckReport run={record.autoCheck} t={t} />}
      {!record.marks.length && !record.autoCheck && <Detail>{t('card.check.nothingHint')}</Detail>}
    </div>
  )
}

/** `stays`: something they wrote in it is not saved, so it is in sight whichever is open. */
interface FoldOf { id: string; label: string; detail: () => ReactNode; strong?: boolean; fresh?: Fresh; own?: boolean; stays?: boolean; onOpen?: () => void }

/** One word each, and what the open one says under them: one at a time. `children`: another that opens by itself. */
function Folds({ folds, start = null, children }: { folds: readonly FoldOf[]; /** The one to open now. */ start?: string | null; children?: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null)
  const id = useId()
  const opened = useOpened<HTMLDivElement>(open)
  useEffect(() => { if (start) setOpen(start) }, [start])
  const shown = folds.filter((fold) => fold.id === open || fold.stays)
  return (
    <div ref={opened} className="min-w-0" data-testid="spec-intent-folds">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        {folds.map((fold) => <Fold key={fold.id} label={fold.label} open={shown.includes(fold)} strong={fold.strong} fresh={fold.fresh} own={fold.own} controls={`${id}-${fold.id}`} onToggle={() => { if (open !== fold.id) fold.onOpen?.(); setOpen(open === fold.id ? null : fold.id) }} testId={`spec-intent-fold-${fold.id}`} />)}
        {children}
      </div>
      {shown.map((fold) => <div key={fold.id} id={`${id}-${fold.id}`} className="mb-1 mt-1 min-w-0 pl-4" data-fold={fold.id}>{fold.detail()}</div>)}
    </div>
  )
}

const foundFold = (record: SpecRecord, label: string): FoldOf[] => record.found && (record.found.places.length > 0 || record.found.today) ? [{ id: 'found', label, detail: () => <FoundDetail found={record.found!} /> }] : []

/** A text of the Intent that does not have to be read. */
type FoldedText = 'problem' | 'outOfScope' | 'constraints'
/** `showMarks`: a reading the person asked for has just left something it would still change. `asksProblem`: why it is worth doing is being written above. */
export function CardFolds({ projectId, record, fresh, checking, showMarks, asksProblem = false, readOnly = false, children }: { projectId: string; record: SpecRecord; fresh: FreshParts; checking: boolean; showMarks: boolean; asksProblem?: boolean; readOnly?: boolean; children?: ReactNode }) {
  const { t } = useTranslation('specPanel')
  const { fields } = useActs().drafts
  const left = openMarks(record).length, settled = record.marks.length - left
  // Marks are for when the reading is over: until then the agent is settling them.
  const wasRead = !checking && (record.marks.length > 0 || !!record.autoCheck || (record.readerSeen != null && record.reading?.state === 'done'))
  /** One of them, under one word. A list has one line for each thing. */
  const text = (id: FoldedText, label: string, testId: string): FoldOf[] => {
    const says = valueOf(id, record), before = fresh.before(id)
    // One that they are writing in is there, with whatever the Intent says in it by now.
    if (!says.trim() && !fields.has(id)) return []
    return [{ id, label, fresh: fresh.of(id), own: fresh.isOwn([id]), stays: fields.get(id) === 'failed', onOpen: () => fresh.see(id), detail: () => (
      <>
        {!readOnly ? <EditableText field={id} value={says} label={label} className="-ml-1 max-w-[75ch] px-1" testId={testId} />
          : id === 'problem' ? <p className="whitespace-pre-wrap break-words text-body text-foreground">{says}</p>
          : <ul className="list-disc space-y-0.5 pl-4 text-body text-foreground">{record[id].map((item) => <li key={item}>{item}</li>)}</ul>}
        {before !== undefined && <Detail className="mt-1 whitespace-pre-wrap">{t('card.before', { text: before })}</Detail>}
      </>
    ) }]
  }
  const folds: FoldOf[] = [
    ...(asksProblem ? [] : text('problem', t('fields.problem'), 'spec-intent-problem')), ...text('outOfScope', t('card.outOfScope'), 'spec-intent-out-of-scope'), ...text('constraints', t('card.constraints'), 'spec-intent-constraints'),
    ...foundFold(record, t('card.found')),
    ...(wasRead ? [{ id: 'check', label: left ? t('card.check.open', { count: left }) : settled ? t('card.check.settled', { count: settled }) : t('card.check.nothing'), strong: left > 0, detail: () => <CheckDetail record={record} projectId={projectId} readOnly={readOnly} /> }] : []),
  ]
  return <Folds folds={folds} start={showMarks ? 'check' : null}>{children}</Folds>
}

/** The same once the Spec is saved: what was found in the project, and what the readings settled without the person. */
export function SavedFolds({ record, children }: { record: SpecRecord; children?: ReactNode }) {
  const { t } = useTranslation('specPanel')
  const folds = [...foundFold(record, t('fields.found')), ...(record.marks.length ? [{ id: 'check', label: t('card.check.settled', { count: record.marks.length }), detail: () => <Marks record={record} /> }] : [])]
  return <Folds folds={folds}>{children}</Folds>
}
