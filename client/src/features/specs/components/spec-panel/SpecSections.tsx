// What a saved Spec holds, section by section: the same truth its agent gets when it
// asks Specrails where the Spec stands.

import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Circle, CircleDot, CircleSlash, Eye, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { SegmentedControl } from '../../../../components/ui/segmented-control'
import { RunStateGlyph } from '../../../../components/ui/run-state/run-state-glyph'
import { formatElapsed } from '../../../../lib/format-duration'
import { localizedRelativeTime } from '../../../../lib/relative-time'
import { cn } from '../../../../lib/utils'
import { CostValue } from '../../../analytics/components/CostValue'
import type { BuildView } from '../../../cloud-profiles/lib/types'
import { useWorkedMs } from '../../hooks/useWorkedMs'
import { specApi } from '../../lib/spec-record-api'
import {
  SPEC_RULE_NAMES, activeCriteria, carefulOf, criterionStanding, limitUsed, proofCommandLine, proofOf, sinceAgreed, verificationIsCurrent,
  type CheckClass, type CriterionKind, type CriterionStanding, type RailLogLine, type SpecCriterion, type SpecRecord, type SpecStanding, type VerificationCheck,
} from '../../lib/spec-record'
import { CardSketch } from '../intent-card/CardSketch'
import { deliveryGapText, limitWords, logLine, ruleSummary, saidUnder, type SpecT } from './spec-words'
import { useSpecAction } from './spec-actions'

const QUIET = 'inline-flex h-6 shrink-0 items-center gap-1 rounded-control px-1.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50'
const INPUT = 'w-full rounded-control border border-input bg-background px-2 py-1 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50'

function Section({ title, aside, children, testId }: { title: string; aside?: ReactNode; children: ReactNode; testId?: string }) {
  const id = useId()
  return (
    <section aria-labelledby={id} data-testid={testId} className="min-w-0">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <h3 id={id} className="text-label text-muted-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

const STANDING_LOOK: Record<CriterionStanding, { icon: typeof Circle; tone: string }> = {
  unproven: { icon: Circle, tone: 'text-muted-foreground' },
  proven: { icon: CircleDot, tone: 'text-accent-info' },
  verified: { icon: CheckCircle2, tone: 'text-accent-success' },
  judgement: { icon: Eye, tone: 'text-accent-review' },
  retired: { icon: CircleSlash, tone: 'text-muted-foreground' },
}

/** Adds, changes or retires a criterion of a saved Spec. Always with its reason: that is what an amendment is. */
function AmendForm({ projectId, specId, criterion, change, onClose, onChanged }: { projectId: string; specId: number; criterion?: SpecCriterion; change: 'added' | 'changed' | 'retired'; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation('specPanel')
  const { busy, run } = useSpecAction(onChanged)
  const [text, setText] = useState(change === 'changed' ? criterion?.text ?? '' : '')
  const [kind, setKind] = useState<CriterionKind>(criterion?.kind ?? 'checkable')
  const [reason, setReason] = useState('')
  const ready = reason.trim().length > 0 && (change === 'retired' || text.trim().length > 0)
  const submit = (): void => {
    void run('amend', async () => {
      await specApi.amend(projectId, specId, { change, ...(criterion ? { criterionId: criterion.id } : {}), ...(change !== 'retired' ? { text: text.trim(), kind } : {}), reason: reason.trim() })
      onClose()
    })
  }
  return (
    <form data-testid="spec-amend-form" onSubmit={(event) => { event.preventDefault(); if (ready) submit() }} className="mt-1.5 flex flex-col gap-1.5 rounded-control border border-border bg-muted/40 p-2">
      <p className="text-label text-foreground">{t(`amend.title.${change}`, { id: criterion?.id ?? '' })}</p>
      {change !== 'retired' && (
        <>
          <textarea rows={2} value={text} onChange={(event) => setText(event.target.value)} aria-label={t('amend.text')} placeholder={t('amend.textPlaceholder')} data-testid="spec-amend-text" className={cn(INPUT, 'resize-y')} />
          <SegmentedControl<CriterionKind> value={kind} onChange={setKind} label={t('amend.kind')} className="self-start" options={[{ value: 'checkable', label: t('criteria.kind.checkable') }, { value: 'judgement', label: t('criteria.kind.judgement') }]} />
        </>
      )}
      <input value={reason} onChange={(event) => setReason(event.target.value)} aria-label={t('amend.reason')} placeholder={t('amend.reasonPlaceholder')} data-testid="spec-amend-reason" className={cn(INPUT, 'h-7')} />
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>{t('common:actions.cancel')}</Button>
        <Button type="submit" size="sm" disabled={!ready || busy !== null} data-testid="spec-amend-submit">
          {busy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t(`amend.submit.${change}`)}
        </Button>
      </div>
    </form>
  )
}

export function CriteriaSection({ projectId, standing, editable, onChanged }: { projectId: string; standing: SpecStanding; editable: boolean; onChanged: () => void }) {
  const { t } = useTranslation('specPanel')
  const { record } = standing
  const [form, setForm] = useState<{ change: 'added' | 'changed' | 'retired'; id?: string } | null>(null)
  const active = activeCriteria(record)
  const retired = record.criteria.filter((criterion) => criterion.retiredBy)
  const built = record.state !== 'saved'
  const notAccepted = standing.gaps.flatMap((gap) => gap.notAccepted ? gap.refs ?? [] : [])
  const row = (criterion: SpecCriterion): ReactNode => {
    const where = criterionStanding(record, criterion, standing.candidateHash, notAccepted)
    const look = STANDING_LOOK[where]
    const Icon = look.icon
    const proof = proofOf(record, criterion.id), since = criterion.retiredBy ? null : sinceAgreed(record, criterion.id)
    return (
      <li key={criterion.id} data-testid="spec-criterion" data-criterion-id={criterion.id} data-standing={where} className="py-1.5">
        <div className="flex items-start gap-2">
          <span className="mt-0.5 w-7 shrink-0 font-mono text-caption text-muted-foreground">{criterion.id}</span>
          <div className="min-w-0 flex-1">
            <p className={cn('break-words text-body', criterion.retiredBy ? 'text-muted-foreground line-through' : 'text-foreground')}>{criterion.text}</p>
            {criterion.shown && !criterion.retiredBy && <p className="mt-0.5 break-words text-caption text-muted-foreground">{t('card.shown', { how: criterion.shown })}</p>}
            {since && <p className="mt-0.5 text-caption text-foreground" data-testid="spec-criterion-since">{t(`criteria.since.${since}`)}</p>}
            {/* A criterion says how it stands only once somebody is building it. */}
            {(built || where === 'judgement' || where === 'retired') && (
              <p className={cn('mt-0.5 inline-flex items-center gap-1 text-caption', look.tone)}>
                <Icon className="h-3 w-3 shrink-0" aria-hidden />{where === 'retired' ? t('criteria.standing.retired', { amendment: criterion.retiredBy }) : t(`criteria.standing.${where}`)}
              </p>
            )}
            {proof && (proof.command || proof.artifact) && <p className="mt-0.5 break-all font-mono text-caption text-muted-foreground">{proofCommandLine(proof) || proof.artifact}</p>}
            {proof?.note && <p className="mt-0.5 break-words text-caption text-muted-foreground">{proof.note}</p>}
          </div>
          {editable && !criterion.retiredBy && (
            <span className="flex shrink-0 items-center">
              <button type="button" onClick={() => setForm({ change: 'changed', id: criterion.id })} aria-label={t('amend.change', { id: criterion.id })} title={t('amend.change', { id: criterion.id })} className={cn(QUIET, 'w-6 justify-center px-0')}><Pencil className="h-3 w-3" aria-hidden /></button>
              {active.length > 1 && <button type="button" onClick={() => setForm({ change: 'retired', id: criterion.id })} aria-label={t('amend.retire', { id: criterion.id })} title={t('amend.retire', { id: criterion.id })} className={cn(QUIET, 'w-6 justify-center px-0')}><Trash2 className="h-3 w-3" aria-hidden /></button>}
            </span>
          )}
        </div>
        {form && form.id === criterion.id && <AmendForm projectId={projectId} specId={record.id} criterion={criterion} change={form.change} onClose={() => setForm(null)} onChanged={onChanged} />}
      </li>
    )
  }
  return (
    <Section title={t('fields.criteria')} testId="spec-criteria" aside={built ? <span className="num text-caption text-muted-foreground">{t('criteria.progress', { proven: standing.summary.criteria.proven, total: standing.summary.criteria.total })}</span> : undefined}>
      <ul className="divide-y divide-border/50">{active.map(row)}{retired.map(row)}</ul>
      {editable && (form?.change === 'added'
        ? <AmendForm projectId={projectId} specId={record.id} change="added" onClose={() => setForm(null)} onChanged={onChanged} />
        : <button type="button" onClick={() => setForm({ change: 'added' })} data-testid="spec-amend-add" className={cn(QUIET, 'mt-1')}><Plus className="h-3 w-3" aria-hidden />{t('amend.add')}</button>)}
    </Section>
  )
}

/** What it does and how the person will see it, said as its card said it. */
export function SpecOutcomeSection({ record }: { record: SpecRecord }) {
  const { t } = useTranslation('specPanel')
  if (!record.outcome && !record.seeing) return null
  return (
    <div data-testid="spec-outcome" className="flex min-w-0 flex-col gap-1.5">
      {record.outcome && <p className="max-w-[75ch] whitespace-pre-wrap break-words text-title font-normal text-foreground">{record.outcome}</p>}
      {record.seeing && <p className="max-w-[110ch] break-words text-body text-foreground">{t('card.seeing', { how: record.seeing })}</p>}
    </div>
  )
}

/** The rest of what was agreed, as it was saved: how it looks, what to be careful with, and why and how far. */
export function SpecTextSection({ projectId, record }: { projectId: string; record: SpecRecord }) {
  const { t } = useTranslation('specPanel')
  const careful = carefulOf(record)
  const block = (label: string, body: ReactNode): ReactNode => (
    <div className="min-w-0">
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-body text-foreground">{body}</dd>
    </div>
  )
  const list = (items: string[]): ReactNode => <ul className="list-disc space-y-0.5 pl-4">{items.map((item) => <li key={item}>{item}</li>)}</ul>
  return (
    <>
      {record.sketch && <CardSketch projectId={projectId} specId={record.id} sketch={record.sketch} />}
      <dl data-testid="spec-text" className="grid min-w-0 gap-3 empty:hidden">
        {careful.length > 0 && block(t('fields.careful'), <ul className="space-y-0.5">{careful.map((item) => <li key={item} className="first-letter:uppercase">{item}</li>)}</ul>)}
        {record.problem && block(t('fields.problem'), <span className="whitespace-pre-wrap">{record.problem}</span>)}
        {record.constraints.length > 0 && block(t('fields.constraints'), list(record.constraints))}
        {record.outOfScope.length > 0 && block(t('fields.outOfScope'), list(record.outOfScope))}
      </dl>
    </>
  )
}

/**
 * `there`: another computer builds it. What is left is what its record tells, and what only that one knows; once it asks
 * whether to deliver it, that question says it all. `onCommands`: shows the commands that hold a proof back, to accept them.
 */
export function DeliveryGapsSection({ standing, there, onCommands }: { standing: SpecStanding; there?: BuildView | null; onCommands?: () => void }) {
  const { t } = useTranslation('specPanel')
  if (standing.record.state !== 'building' || there?.progress?.asks?.delivery) return null
  return (
    <Section title={t('gaps.heading')} testId="spec-gaps">
      {standing.gaps.length === 0
        ? <p className="inline-flex items-center gap-1.5 text-body text-foreground"><CheckCircle2 className="h-3.5 w-3.5 text-accent-success" aria-hidden />{t('gaps.none')}</p>
        : <ul className="list-disc space-y-0.5 pl-4 text-body text-foreground">{standing.gaps.map((gap) => (
          <li key={`${gap.kind}${gap.notAccepted ? ':not-accepted' : ''}`}>{deliveryGapText(t, gap, standing, there?.computer.name)}
            {gap.notAccepted && onCommands && <> <button type="button" data-testid="spec-gap-commands" onClick={onCommands} className="rounded-control text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{t('gaps.seeCommands')}</button></>}
          </li>))}</ul>}
    </Section>
  )
}

const FAILING: readonly CheckClass[] = ['new', 'environment', 'preexisting', 'flaky']
function CheckRow({ check, t }: { check: VerificationCheck; t: SpecT }) {
  return (
    <li className="py-1">
      <p className="break-all font-mono text-caption text-foreground">{check.criterion ? <span className="text-muted-foreground">{check.criterion} · </span> : null}{check.command}</p>
      {check.detail && <p className="break-words text-caption text-muted-foreground">{check.detail}</p>}
      {check.output && (
        <details className="mt-0.5">
          <summary className="cursor-pointer rounded-control text-caption text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{t('verification.output')}</summary>
          <pre className="mt-1 max-h-48 overflow-auto rounded-control bg-muted p-2 font-mono text-caption text-foreground">{check.output}</pre>
        </details>
      )}
    </li>
  )
}

export function VerificationSection({ standing }: { standing: SpecStanding }) {
  const { t } = useTranslation('specPanel')
  const last = standing.lastVerification
  if (standing.notKnown?.includes('lastVerification') || (!standing.workspace && !last)) return null
  const current = verificationIsCurrent(standing)
  const groups = FAILING.map((kind) => ({ kind, checks: (last?.checks ?? []).filter((check) => check.class === kind) })).filter((group) => group.checks.length)
  const passed = (last?.checks ?? []).filter((check) => check.class === 'passed').length
  return (
    <Section title={t('verification.heading')} testId="spec-verification">
      {!last ? <p className="text-body text-muted-foreground">{t('verification.never')}</p> : (
        <>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-body text-foreground" data-testid="spec-verification-line" data-current={current} data-deliverable={last.deliverable}>
            <RunStateGlyph state={!current ? 'queued' : last.deliverable ? 'done' : 'failed'} size="sm" />
            <span>{!current ? t('verification.stale') : last.deliverable ? t('verification.passed') : t('verification.failed')}</span>
            <span className="num text-caption text-muted-foreground">{t('verification.counts', { passed, total: last.checks.length })} · {localizedRelativeTime(last.at)}</span>
          </p>
          {last.missing && <p className="mt-1 break-words text-body text-accent-warning">{last.missing}</p>}
          {groups.map((group) => (
            <div key={group.kind} className="mt-2" data-testid={`spec-verification-${group.kind}`}>
              <p className={cn('text-label', group.kind === 'new' ? 'text-destructive' : 'text-muted-foreground')}>{t(`verification.class.${group.kind}`, { count: group.checks.length })}</p>
              <ul className="divide-y divide-border/50">{group.checks.map((check, index) => <CheckRow key={`${check.command}:${index}`} check={check} t={t} />)}</ul>
            </div>
          ))}
        </>
      )}
    </Section>
  )
}

export function ReviewSection({ record }: { record: SpecRecord }) {
  const { t } = useTranslation('specPanel')
  if (!record.reviews.length) return null
  const open = record.findings.filter((finding) => finding.state === 'open').sort((a, b) => Number(b.blocking) - Number(a.blocking))
  const closed = record.findings.filter((finding) => finding.state === 'closed')
  const last = record.reviews[record.reviews.length - 1]!
  return (
    <Section title={t('review.heading')} testId="spec-review" aside={<span className="num text-caption text-muted-foreground">{t('review.rounds', { count: record.reviews.length })}</span>}>
      <p className="flex items-start gap-1.5 text-body text-foreground">
        <RunStateGlyph state={last.approved ? 'done' : 'review'} size="sm" className="mt-0.5" />
        <span className="min-w-0 break-words">{last.approved ? t('review.approved') : t('review.notApproved')}{last.summary ? ` ${last.summary}` : ''}</span>
      </p>
      {open.length > 0 && (
        <ul className="mt-1 divide-y divide-border/50">
          {open.map((finding) => (
            <li key={finding.id} data-testid="spec-finding" data-blocking={finding.blocking} className="flex items-start gap-2 py-1.5">
              <span className="mt-0.5 w-7 shrink-0 font-mono text-caption text-muted-foreground">{finding.id}</span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-body text-foreground">{finding.text}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground">
                  <span className={finding.blocking ? 'font-medium text-destructive' : undefined}>{finding.harm ? t('review.withHarm', { harm: t(`review.harm.${finding.harm}`) }) : finding.blocking ? t('review.blocking') : t('review.note')}</span>
                  {finding.quick && !finding.left && <span>{t('review.quick')}</span>}
                  {finding.ref && <span>{finding.ref}</span>}
                  {finding.file && <span className="break-all font-mono">{finding.file}{finding.line ? `:${finding.line}` : ''}</span>}
                </p>
                {finding.left && <p className="mt-0.5 break-words text-caption text-muted-foreground">{t('review.left', { reason: finding.left })}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer rounded-control text-caption text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{t('review.closed', { count: closed.length })}</summary>
          <ul className="mt-1 space-y-1">{closed.map((finding) => <li key={finding.id} className="break-words text-caption text-muted-foreground"><span className="font-mono">{finding.id}</span> {finding.text}</li>)}</ul>
        </details>
      )}
    </Section>
  )
}

/** One thing that was decided or changed: what, and under it why, by whom and with which words. */
function Decided({ id, text, about, said, struck = false, ...data }: { id?: string; text: ReactNode; about: ReadonlyArray<string | false | undefined>; said?: string; struck?: boolean; 'data-testid': string; 'data-state'?: string }) {
  const { t } = useTranslation('specPanel')
  return (
    <li className="flex items-start gap-2 py-1.5" {...data}>
      <span className="mt-0.5 w-7 shrink-0 font-mono text-caption text-muted-foreground">{id}</span>
      <div className="min-w-0 flex-1">
        <p className={cn('break-words text-body', struck ? 'text-muted-foreground line-through' : 'text-foreground')}>{text}</p>
        <p className="mt-0.5 break-words text-caption text-muted-foreground">{[...about, said && t('card.youSaid', { words: said })].filter(Boolean).join(' · ')}</p>
      </div>
    </li>
  )
}

/** What the person answered, what was decided for them or since, and how the criteria changed after they agreed. */
export function DecisionsSection({ record }: { record: SpecRecord }) {
  const { t } = useTranslation('specPanel')
  const settled = record.amendments.filter((item) => item.state !== 'pending')
  const instead = (ids: string[] | undefined): string | false => !!ids?.length && t('decisions.replaces', { ids: ids.join(', ') })
  const answered = record.openQuestions.filter((item) => item.answer || item.delegated)
  if (!record.decisions.length && !settled.length && !answered.length) return null
  return (
    <Section title={t('decisions.heading')} testId="spec-decisions">
      <ul className="divide-y divide-border/50">
        {answered.map((item) => <Decided key={item.question} data-testid="spec-answer" text={<><span className="text-muted-foreground">{item.question}</span> {item.answer}</>} said={item.said?.text}
          about={[t(`decisions.answer.${item.delegated ? 'delegated' : item.settledBy === 'recommended' ? 'recommended' : 'person'}`)]} />)}
        {settled.map((item) => <Decided key={item.id} id={item.id} data-testid="spec-amendment" data-state={item.state} struck={item.state === 'rejected'} said={item.said?.text}
          text={t(`amend.did.${item.change}`, { id: item.criterionId, before: item.before ?? '', after: item.after ?? '' })} about={[item.reason, t(`decisions.by.${item.by}`), instead(item.replaces), item.state === 'rejected' && t('amend.rejected')]} />)}
        {record.decisions.map((decision) => <Decided key={decision.id} id={decision.id} data-testid="spec-decision" data-state={decision.replacedBy && 'replaced'} struck={!!decision.replacedBy} text={decision.text} said={decision.said?.text ?? decision.turned?.said?.text}
          about={decision.replacedBy ? [t('decisions.replacedBy', { id: decision.replacedBy })] : [...(decision.turned ? [t('card.turned', { text: decision.turned.text })] : [decision.reason, t(`decisions.by.${decision.by}`), decision.outsideSpec && t('decisions.outsideSpec')]),
            instead(decision.replaces), decision.beforePublishing && t(decision.filledIn ? 'decisions.filledIn' : 'decisions.empty')]} />)}
      </ul>
    </Section>
  )
}

function Meter({ value, label }: { value: number; label: string }) {
  // Amber is cost: it shows when most of a limit is used; red when it is gone.
  const tone = value >= 1 ? 'bg-destructive' : value >= 0.8 ? 'bg-accent-warning' : 'bg-foreground'
  return (
    <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} className="block h-1 w-full overflow-hidden rounded-pill bg-muted">
      <span className={cn('block h-full rounded-pill', tone)} style={{ width: `${Math.max(2, Math.round(value * 100))}%` }} />
    </span>
  )
}

/** The rules of this Spec, and how much of its limits it has used. */
export function RulesSection({ standing, action }: { standing: SpecStanding; action?: ReactNode }) {
  const { t } = useTranslation('specPanel')
  const { rules, usage, record } = standing
  const workedMs = useWorkedMs(usage?.workedMs ?? 0, !!usage?.workingSince), worked = formatElapsed(workedMs)
  const used = limitUsed(usage && { ...usage, workedMs }, rules.budget)
  const limit = limitWords(t, rules.budget)
  const changed = new Set(Object.keys(record.rules))
  return (
    <Section title={t('rules.heading')} testId="spec-rules" aside={action}>
      {usage && standing.workspace && (
        <div className="mb-2 grid gap-x-4 gap-y-2 @md/spec:grid-cols-2" data-testid="spec-usage">
          <div className="min-w-0">
            <p className="flex items-baseline justify-between gap-2 text-body text-foreground"><span>{t('rules.usage.time')}</span><span className="num">{rules.budget.minutes === null ? worked : t('rules.usage.of', { used: worked, limit: limit.time })}</span></p>
            {used.time !== null && <Meter value={used.time} label={t('rules.usage.time')} />}
          </div>
          <div className="min-w-0">
            <p className="flex items-baseline justify-between gap-2 text-body text-foreground"><span>{t('rules.usage.spend')}</span>
              <span className="num">{usage.spentUsd === null ? t('rules.usage.unknown') : rules.budget.spendUsd === null ? <CostValue usd={usage.spentUsd} /> : <><CostValue usd={usage.spentUsd} /> / {limit.spend}</>}</span>
            </p>
            {used.spend !== null && <Meter value={used.spend} label={t('rules.usage.spend')} />}
          </div>
          {/* The limits count what is done on the computer that has it. */}
          {usage.total && (
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-caption text-muted-foreground @md/spec:col-span-2" data-testid="spec-usage-total">
              <span className="min-w-0 flex-1">{t('rules.usage.total')}</span>
              <span className="num shrink-0">{formatElapsed(usage.total.workedMs + workedMs - usage.workedMs)}</span>
              {usage.total.spentUsd !== null && <CostValue usd={usage.total.spentUsd} className="shrink-0" />}
            </p>
          )}
        </div>
      )}
      <ul className="space-y-0.5">
        {SPEC_RULE_NAMES.map((rule) => (
          <li key={rule} data-testid="spec-rule" data-rule={rule} data-changed={changed.has(rule)} className="flex flex-wrap items-baseline gap-x-2 text-body">
            {/* What nobody chose weighs less than what they agreed to. */}
            <span className={changed.has(rule) ? 'text-foreground' : 'text-muted-foreground'}>{ruleSummary(t, rule, rules)}</span>
            {changed.has(rule) && <span className="text-caption text-muted-foreground">{t('rules.changedForSpec')}</span>}
          </li>
        ))}
      </ul>
    </Section>
  )
}

function LogLine({ line, className }: { line: RailLogLine; className: string }) {
  const { t } = useTranslation('specPanel'), said = saidUnder(line)
  return (
    <li className={cn('flex items-baseline gap-2', className)}>
      <span className="min-w-0 flex-1 break-words">{logLine(t, line)}{said && <span className="block text-caption text-muted-foreground" data-testid="spec-supervisor-said">{said}</span>}</span>
      <span className="num shrink-0 text-caption text-muted-foreground">{localizedRelativeTime(line.at)}</span>
    </li>
  )
}
/** What the supervisor did while nobody was there, the latest first. */
export function SupervisorSection({ standing }: { standing: SpecStanding }) {
  const { t } = useTranslation('specPanel')
  const log = standing.supervisor.log
  if (!log.length) return null
  const lines = [...log].reverse()
  return (
    <Section title={t('log.heading')} testId="spec-supervisor">
      <ul className="space-y-0.5">
        {lines.slice(0, 4).map((line, index) => <LogLine key={`${line.at}:${index}`} line={line} className="text-body text-foreground" />)}
      </ul>
      {lines.length > 4 && (
        <details className="mt-1">
          <summary className="cursor-pointer rounded-control text-caption text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{t('log.earlier', { count: lines.length - 4 })}</summary>
          <ul className="mt-1 space-y-0.5">{lines.slice(4).map((line, index) => <LogLine key={`${line.at}:${index}`} line={line} className="text-caption text-muted-foreground" />)}</ul>
        </details>
      )}
    </Section>
  )
}
