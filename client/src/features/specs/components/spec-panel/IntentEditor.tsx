// An Intent, while a conversation defines it: the person corrects it by hand (or by
// talking), accepts each criterion the agent worded, and settles what a fresh reader
// marked. Saving it makes it a Spec; from then on its criteria change only by amendment.

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleHelp, Loader2, Plus, ScanSearch, Square, WandSparkles, X } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { SegmentedControl } from '../../../../components/ui/segmented-control'
import { cn } from '../../../../lib/utils'
import { specApi, type IntentPatch } from '../../lib/spec-record-api'
import { activeCriteria, intentGaps, openMarks, type CriterionKind, type ReaderMark, type SpecCriterion, type SpecQuestion, type SpecRecord } from '../../lib/spec-record'
import { intentGapText, type SpecT } from './spec-words'
import { useSpecAction } from './spec-actions'
import { AutoCheckReport } from './AutoCheckReport'
import { SpecRepositories, useBuildableRepositories } from './SpecRepositories'

const FIELD = 'w-full resize-none rounded-control border border-transparent bg-transparent px-2 py-1 text-body text-foreground placeholder:text-muted-foreground transition-colors hover:border-border focus-visible:border-input focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed'
const QUIET = 'inline-flex h-6 shrink-0 items-center gap-1 rounded-control px-1.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50'

/** Text the person edits in place: it saves when they leave the field (or press ⌘↵), and follows the Spec while they are not in it. */
function EditableText({ value, onCommit, label, placeholder, disabled, multiline = true, className, testId }: {
  value: string
  onCommit: (next: string) => void
  label: string
  placeholder?: string
  disabled?: boolean
  multiline?: boolean
  className?: string
  testId?: string
}) {
  const [draft, setDraft] = useState(value)
  const editing = useRef(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  // What the agent (or another window) changed shows at once, unless the person is typing here.
  useEffect(() => { if (!editing.current) setDraft(value) }, [value])
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight}px`
  }, [draft])
  // Measured while hidden or collapsed (a plan strip opening, a narrow pane) the height stays a sliver
  // and the text looks empty: measure again whenever the field's width changes.
  useEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return
    let width = node.clientWidth
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return
      width = node.clientWidth
      node.style.height = 'auto'
      node.style.height = `${node.scrollHeight}px`
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const commit = (): void => {
    editing.current = false
    const next = draft.trim()
    if (next !== value.trim()) onCommit(next)
    else setDraft(value)
  }
  return (
    <textarea
      ref={ref}
      rows={1}
      value={draft}
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      data-testid={testId}
      onFocus={() => { editing.current = true }}
      onChange={(event) => setDraft(multiline ? event.target.value : event.target.value.replace(/\n/g, ' '))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); editing.current = false; setDraft(value); event.currentTarget.blur() }
        if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.blur() }
      }}
      className={cn(FIELD, className)}
    />
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="flex items-baseline gap-2 px-2">
        <span className="text-label text-muted-foreground">{label}</span>
        {hint && <span className="text-caption text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

/** What the fresh reader said about one thing, with what the person can do about it. */
/** `question`: a mark that asks something only the person knows; they answer it here, or leave it to the agent. */
function MarkNote({ mark, t, busy, primary, question, onDismiss }: { mark: ReaderMark; t: SpecT; busy: boolean; primary?: { label: string; onSelect: () => void }; question?: { onAnswer: (answer: string) => void; onDelegate: () => void }; onDismiss: () => void }) {
  return (
    <div data-testid="spec-mark" data-mark-id={mark.id} className="ml-2 mt-1 rounded-control border border-accent-warning/30 bg-accent-warning/10 px-2.5 py-2">
      <p className="flex items-start gap-1.5 text-body text-foreground">
        <ScanSearch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-warning" aria-hidden />
        <span className="min-w-0 break-words"><span className="sr-only">{t('intent.mark.label')}: </span>{mark.text}</span>
      </p>
      {mark.suggestion && <p className="mt-1 break-words pl-5 text-body text-muted-foreground"><span className="font-medium text-foreground">{t('intent.mark.suggestion')}</span> {mark.suggestion}</p>}
      {question && (
        <div className="mt-1 pl-4">
          <EditableText value="" onCommit={(answer) => { if (answer) question.onAnswer(answer) }} label={t('intent.answerLabel', { question: mark.text })}
            placeholder={t('intent.mark.answerPlaceholder')} disabled={busy} testId="spec-mark-answer" />
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-4">
        {question && <button type="button" disabled={busy} onClick={question.onDelegate} data-testid="spec-mark-delegate" className={QUIET}>{t('intent.mark.delegate')}</button>}
        {primary && <button type="button" disabled={busy} onClick={primary.onSelect} data-testid="spec-mark-apply" className={cn(QUIET, 'text-foreground')}><Check className="h-3 w-3" aria-hidden />{primary.label}</button>}
        <button type="button" disabled={busy} onClick={onDismiss} data-testid="spec-mark-dismiss" className={QUIET}>{t('intent.mark.dismiss')}</button>
      </div>
    </div>
  )
}

function CriterionRow({ criterion, marks, t, busy, onText, onKind, onAccept, onRemove, onUseSuggestion, onDismiss }: {
  criterion: SpecCriterion
  marks: ReaderMark[]
  t: SpecT
  busy: boolean
  onText: (text: string) => void
  onKind: (kind: CriterionKind) => void
  onAccept: () => void
  onRemove: () => void
  onUseSuggestion: (mark: ReaderMark) => void
  onDismiss: (mark: ReaderMark) => void
}) {
  return (
    <li data-testid="spec-intent-criterion" data-criterion-id={criterion.id} data-accepted={criterion.accepted} className="py-1.5">
      <div className="flex items-start gap-1">
        <span className="mt-1 w-8 shrink-0 pl-2 font-mono text-caption text-muted-foreground">{criterion.id}</span>
        <div className="min-w-0 flex-1">
          <EditableText value={criterion.text} onCommit={onText} label={t('intent.criterionLabel', { id: criterion.id })} disabled={busy} className="py-0.5" />
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 pl-2">
            <SegmentedControl<CriterionKind>
              value={criterion.kind}
              onChange={onKind}
              label={t('intent.kindLabel', { id: criterion.id })}
              options={[{ value: 'checkable', label: t('criteria.kind.checkable') }, { value: 'judgement', label: t('criteria.kind.judgement') }]}
            />
            {criterion.accepted
              ? <span className="inline-flex items-center gap-1 text-caption text-muted-foreground"><Check className="h-3 w-3 text-accent-success" aria-hidden />{t('intent.accepted')}</span>
              : <button type="button" disabled={busy} onClick={onAccept} data-testid="spec-intent-accept" className={cn(QUIET, 'border border-border text-foreground')}><Check className="h-3 w-3" aria-hidden />{t('intent.accept')}</button>}
            {!criterion.accepted && <span className="text-caption text-muted-foreground">{t('intent.wordedByAgent')}</span>}
          </div>
        </div>
        <button type="button" disabled={busy} onClick={onRemove} aria-label={t('intent.removeCriterion', { id: criterion.id })} title={t('intent.removeCriterion', { id: criterion.id })} className={cn(QUIET, 'mt-0.5 w-6 justify-center px-0')}><X className="h-3.5 w-3.5" aria-hidden /></button>
      </div>
      {marks.map((mark) => (
        <div key={mark.id} className="pl-8">
          <MarkNote mark={mark} t={t} busy={busy} onDismiss={() => onDismiss(mark)} primary={mark.suggestion ? { label: t('intent.mark.useSuggestion'), onSelect: () => onUseSuggestion(mark) } : undefined} />
        </div>
      ))}
    </li>
  )
}

function AddLine({ label, placeholder, disabled, onAdd, testId }: { label: string; placeholder: string; disabled: boolean; onAdd: (text: string) => void; testId: string }) {
  const [text, setText] = useState('')
  const add = (): void => { const next = text.trim(); if (!next) return; onAdd(next); setText('') }
  return (
    <div className="flex items-center gap-1 pl-8">
      <input
        value={text}
        aria-label={label}
        placeholder={placeholder}
        disabled={disabled}
        data-testid={testId}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add() } }}
        className={cn(FIELD, 'h-7 flex-1 border-dashed border-border')}
      />
      <button type="button" disabled={disabled || !text.trim()} onClick={add} aria-label={label} title={label} className={cn(QUIET, 'w-6 justify-center px-0')}><Plus className="h-3.5 w-3.5" aria-hidden /></button>
    </div>
  )
}

/** A short list the person keeps one line each (constraints, what is out of scope). */
function LineList({ label, hint, items, empty, placeholder, disabled, onChange, testId }: { label: string; hint?: string; items: string[]; empty: string; placeholder: string; disabled: boolean; onChange: (items: string[]) => void; testId: string }) {
  return (
    <Field label={label} hint={hint}>
      <EditableText
        value={items.join('\n')}
        onCommit={(text) => onChange(text.split('\n').map((line) => line.replace(/^[-*•]\s*/, '').trim()).filter(Boolean))}
        label={label}
        placeholder={items.length ? placeholder : empty}
        disabled={disabled}
        testId={testId}
      />
    </Field>
  )
}

export function IntentEditor({ projectId, record, unread, onChanged }: { projectId: string; record: SpecRecord; /** Something in it changed since the fresh reader read it. */ unread?: boolean; onChanged: () => void }) {
  const { t } = useTranslation('specPanel')
  const { busy, run } = useSpecAction(onChanged)
  const working = busy !== null
  const headingId = useId()
  const criteria = activeCriteria(record)
  const marks = openMarks(record)
  const looseMarks = marks.filter((mark) => !mark.criterionId || !criteria.some((criterion) => criterion.id === mark.criterionId))
  const buildable = useBuildableRepositories(projectId)
  const gaps = intentGaps(record, buildable.length)
  const pending = criteria.filter((criterion) => !criterion.accepted)
  const auto = record.autoCheck?.state === 'running' ? record.autoCheck : undefined
  // What only the person can write: Auto Check settles everything else.
  const unwritten = gaps.some((gap) => gap.kind !== 'acceptance' && gap.kind !== 'questions' && gap.kind !== 'marks')

  const edit = (name: string, patch: IntentPatch): void => { void run(name, () => specApi.editIntent(projectId, record.id, patch)) }
  const criteriaWith = (change: (list: Array<{ id?: string; text: string; kind?: CriterionKind }>) => Array<{ id?: string; text: string; kind?: CriterionKind }>): void => {
    edit('criteria', { criteria: change(criteria.map((criterion) => ({ id: criterion.id, text: criterion.text, kind: criterion.kind }))) })
  }
  const questionsWith = (change: (list: SpecQuestion[]) => SpecQuestion[]): void => edit('questions', { openQuestions: change(record.openQuestions.map((item) => ({ ...item }))) })
  const dismiss = (mark: ReaderMark): void => { void run(`dismiss:${mark.id}`, () => specApi.dismissMark(projectId, record.id, mark.id)) }
  // A question of the reader: the person's answer, or "you decide", becomes one of the Intent's open questions.
  const answerMark = (mark: ReaderMark, answer: { answer: string } | { delegated: true }): void => { void run(`answer:${mark.id}`, () => specApi.answerMark(projectId, record.id, mark.id, answer)) }
  // A coverage mark asks for a criterion that is not there: adding it answers the mark.
  const addFromMark = (mark: ReaderMark): void => {
    void run(`mark:${mark.id}`, async () => {
      await specApi.editIntent(projectId, record.id, { criteria: [...criteria.map((criterion) => ({ id: criterion.id, text: criterion.text, kind: criterion.kind })), { text: mark.suggestion! }] })
      return specApi.dismissMark(projectId, record.id, mark.id)
    })
  }

  return (
    <section aria-labelledby={headingId} data-testid="spec-intent-editor" className="flex min-w-0 flex-col gap-3">
      <h3 id={headingId} className="sr-only">{t('intent.heading')}</h3>
      <EditableText value={record.title} onCommit={(title) => edit('title', { title })} label={t('fields.title')} placeholder={t('intent.placeholder.title')} disabled={working} multiline={false} className="text-title font-semibold" testId="spec-intent-title" />
      <Field label={t('fields.problem')}>
        <EditableText value={record.problem} onCommit={(problem) => edit('problem', { problem })} label={t('fields.problem')} placeholder={t('intent.placeholder.problem')} disabled={working} testId="spec-intent-problem" />
      </Field>
      <Field label={t('fields.outcome')}>
        <EditableText value={record.outcome} onCommit={(outcome) => edit('outcome', { outcome })} label={t('fields.outcome')} placeholder={t('intent.placeholder.outcome')} disabled={working} testId="spec-intent-outcome" />
      </Field>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 px-2">
          <span className="text-label text-muted-foreground">{t('fields.criteria')}</span>
          <span className="text-caption text-muted-foreground">{t('intent.criteriaHint')}</span>
          {pending.length > 1 && (
            <button type="button" disabled={working} onClick={() => void run('accept-all', () => specApi.accept(projectId, record.id))} data-testid="spec-intent-accept-all" className={cn(QUIET, 'ml-auto border border-border text-foreground')}>
              <Check className="h-3 w-3" aria-hidden />{t('intent.acceptAll', { count: pending.length })}
            </button>
          )}
        </div>
        {criteria.length > 0 && (
          <ul className="divide-y divide-border/50">
            {criteria.map((criterion) => (
              <CriterionRow
                key={criterion.id}
                criterion={criterion}
                marks={marks.filter((mark) => mark.criterionId === criterion.id)}
                t={t}
                busy={working}
                onText={(text) => criteriaWith((list) => text ? list.map((item) => item.id === criterion.id ? { ...item, text } : item) : list.filter((item) => item.id !== criterion.id))}
                onKind={(kind) => { if (kind !== criterion.kind) criteriaWith((list) => list.map((item) => item.id === criterion.id ? { ...item, kind } : item)) }}
                onAccept={() => void run(`accept:${criterion.id}`, () => specApi.accept(projectId, record.id, [criterion.id]))}
                onRemove={() => criteriaWith((list) => list.filter((item) => item.id !== criterion.id))}
                onUseSuggestion={(mark) => criteriaWith((list) => list.map((item) => item.id === criterion.id ? { ...item, text: mark.suggestion! } : item))}
                onDismiss={dismiss}
              />
            ))}
          </ul>
        )}
        <div className="mt-1">
          <AddLine label={t('intent.addCriterion')} placeholder={t('intent.placeholder.criterion')} disabled={working} onAdd={(text) => criteriaWith((list) => [...list, { text }])} testId="spec-intent-add-criterion" />
        </div>
      </div>

      {looseMarks.length > 0 && (
        <div className="min-w-0" data-testid="spec-intent-loose-marks">
          <span className="px-2 text-label text-muted-foreground">{t('intent.readerHeading')}</span>
          {looseMarks.map((mark) => (
            <MarkNote key={mark.id} mark={mark} t={t} busy={working} onDismiss={() => dismiss(mark)}
              question={mark.about === 'question' ? { onAnswer: (answer) => answerMark(mark, { answer }), onDelegate: () => answerMark(mark, { delegated: true }) } : undefined}
              primary={mark.about === 'coverage' && mark.suggestion ? { label: t('intent.mark.addAsCriterion'), onSelect: () => addFromMark(mark) } : undefined} />
          ))}
        </div>
      )}

      {record.openQuestions.length > 0 && (
        <div className="min-w-0" data-testid="spec-intent-questions">
          <div className="flex items-baseline gap-2 px-2">
            <span className="text-label text-muted-foreground">{t('fields.questions')}</span>
            <span className="text-caption text-muted-foreground">{t('intent.questionsHint')}</span>
          </div>
          <ul className="divide-y divide-border/50">
            {record.openQuestions.map((item, index) => (
              <li key={`${index}:${item.question}`} className="py-1.5" data-testid="spec-intent-question" data-settled={!!item.answer || !!item.delegated}>
                <p className="flex items-start gap-1.5 px-2 text-body text-foreground"><CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 break-words">{item.question}</span></p>
                <div className="flex items-start gap-1 pl-5">
                  <EditableText
                    value={item.answer ?? ''}
                    onCommit={(answer) => questionsWith((list) => list.map((entry, at) => at === index ? { question: entry.question, ...(answer ? { answer } : {}) } : entry))}
                    label={t('intent.answerLabel', { question: item.question })}
                    placeholder={item.delegated ? t('intent.delegated') : t('intent.placeholder.answer')}
                    disabled={working}
                  />
                  {!item.answer && (
                    <button type="button" disabled={working} aria-pressed={!!item.delegated} data-testid="spec-intent-delegate"
                      onClick={() => questionsWith((list) => list.map((entry, at) => at === index ? { question: entry.question, ...(entry.delegated ? {} : { delegated: true }) } : entry))}
                      className={cn(QUIET, 'mt-0.5 border border-border aria-pressed:bg-muted aria-pressed:text-foreground')}>
                      {t('intent.delegate')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <SpecRepositories projectId={projectId} record={record} onChanged={onChanged} />
      <LineList label={t('fields.constraints')} hint={t('intent.onePerLine')} items={record.constraints} empty={t('intent.placeholder.constraints')} placeholder={t('intent.placeholder.constraints')} disabled={working} onChange={(constraints) => edit('constraints', { constraints })} testId="spec-intent-constraints" />
      <LineList label={t('fields.outOfScope')} hint={t('intent.onePerLine')} items={record.outOfScope} empty={t('intent.placeholder.outOfScope')} placeholder={t('intent.placeholder.outOfScope')} disabled={working} onChange={(outOfScope) => edit('out-of-scope', { outOfScope })} testId="spec-intent-out-of-scope" />

      <div className="flex flex-col gap-2 border-t border-border pt-3">
        {!auto && record.autoCheck && <AutoCheckReport run={record.autoCheck} t={t} />}
        {auto ? (
          <p role="status" className="text-body text-muted-foreground" data-testid="spec-auto-check-status">{t('autoCheck.hint', { count: auto.changes.length })}</p>
        ) : gaps.length > 0 ? (
          <div data-testid="spec-intent-gaps">
            <p className="text-label text-muted-foreground">{t('intent.gapsHeading')}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-body text-foreground">
              {gaps.map((gap) => <li key={gap.kind}>{intentGapText(t, gap)}</li>)}
            </ul>
          </div>
        ) : (
          <p className="text-body text-muted-foreground" data-testid="spec-intent-ready">{!record.readerSeen ? t('intent.readyUnread') : unread ? t('intent.readyChanged') : t('intent.readyRead')}</p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {auto ? <>
            <Button type="button" variant="outline" size="sm" disabled={busy === 'stop-auto-check'} data-testid="spec-auto-check-stop" onClick={() => void run('stop-auto-check', () => specApi.stopAutoCheck(projectId, record.id))}>
              <Square className="mr-1.5 h-3 w-3" aria-hidden />{t('autoCheck.stop')}
            </Button>
            <Button type="button" size="sm" disabled data-testid="spec-auto-check-running">
              <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />{t('autoCheck.running', { pass: Math.max(1, auto.pass), max: auto.maxPasses })}
            </Button>
          </> : <>
          {record.readerSeen != null && (
            <Button type="button" variant="outline" size="sm" disabled={working || !criteria.length} data-testid="spec-intent-check" onClick={() => void run('check', () => specApi.check(projectId, record.id))}>
              {busy === 'check' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <ScanSearch className="mr-1.5 h-3 w-3" aria-hidden />}
              {busy === 'check' ? t('intent.checking') : t('intent.check')}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" disabled={working || unwritten} title={t('autoCheck.explain')} data-testid="spec-auto-check" onClick={() => void run('auto-check', () => specApi.autoCheck(projectId, record.id))}>
            {busy === 'auto-check' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <WandSparkles className="mr-1.5 h-3 w-3" aria-hidden />}
            {t('autoCheck.name')}
          </Button>
          <Button type="button" size="sm" disabled={working || gaps.length > 0} data-testid="spec-intent-save" onClick={() => void run('save', () => specApi.save(projectId, record.id))}>
            {busy === 'save' && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}
            {busy === 'save' ? t('intent.saving') : t('intent.save')}
          </Button>
          </>}
        </div>
      </div>
    </section>
  )
}
