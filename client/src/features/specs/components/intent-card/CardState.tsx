// The card's first line: where the Intent stands, in words, and what can be done about it when something can.

import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { RunStateGlyph } from '../../../../components/ui/run-state/run-state-glyph'
import type { RunState } from '../../../../components/ui/run-state/run-state'
import { shortTime } from '../../../../lib/relative-time'
import { cn } from '../../../../lib/utils'
import type { ChangedMeanwhile } from '../../lib/agreement-store'
import { isBlank, unanswered } from '../../lib/intent-card'
import { specApi } from '../../lib/spec-record-api'
import type { IntentReading, IntentStage, IntentView, KeptYes, SpecRecord } from '../../lib/spec-record'
import { useSpecAction } from '../spec-panel/spec-actions'
import type { SpecT } from '../spec-panel/spec-words'
import { QUIET } from './card-parts'
import { useActs } from './use-intent-acts'

/** Each stage in the app's status vocabulary. */
export const STAGE_STATE: Record<IntentStage, RunState> = { incomplete: 'queued', checking: 'working', failed: 'blocked', asks: 'needs-input', unread: 'queued', ready: 'review' }

/** The words of a stage, the same wherever an Intent is named: its card, the strip of its mission, a plan. */
export function stageWords(t: SpecT, view: IntentView, record: SpecRecord | null): string {
  const auto = record?.autoCheck?.state === 'running' ? record.autoCheck : null
  if (auto) return t('autoCheck.running', { pass: Math.max(1, auto.pass), max: auto.maxPasses })
  switch (view.stage) {
    case 'checking': return t(record?.reading?.state === 'settling' ? 'card.state.settling' : 'card.state.reading')
    case 'asks': return t('card.state.asks', { count: record ? unanswered(record) : view.asks })
    case 'unread': return t(record?.readerSeen != null ? 'card.state.changed' : 'card.state.unread')
    default: return t(`card.state.${view.stage}`)
  }
}

/** Why it could not be read, and when that is tried again if their yes waits for it. */
export function failedWords(t: SpecT, reading: Pick<IntentReading, 'why' | 'detail'> | undefined, kept: KeptYes | null | undefined): string {
  const reason = reading?.why ? t(`card.state.why.${reading.why}`) : reading?.detail ?? ''
  return t('card.state.failedWhy', { reason: kept?.again ? t('card.state.again', { reason, time: shortTime(kept.again) }) : reason }).trim()
}

/** What is said of a press that was not done because the card does not say what they had in front. */
export const changedWords = (t: SpecT, { less }: ChangedMeanwhile): string => t(less ? 'card.takenOut' : 'card.changedSince')

/** The ones whose words name Auto Check: who that is goes with them. */
const NAMES_AUTO_CHECK: ReadonlySet<string> = new Set<IntentStage>(['checking', 'failed', 'unread', 'ready'])
/** The line itself: the lamp and its words, what can be done about it, and under it what else there is to know. */
export function StateLine({ stage, state, words, failed, looked = true, children }: { stage: string; state: RunState; words: string; /** It could not be read: `failedWords`. */ failed?: string; /** False: nobody looked at the project to write it. */ looked?: boolean; children?: ReactNode }) {
  const { t } = useTranslation('specPanel')
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-testid="spec-intent-state" data-stage={stage}>
      {/* What can be done goes under the words, not under the lamp, when it does not fit beside them. */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 pl-5 text-body text-muted-foreground">
        <span className="-ml-5 flex min-w-0 items-start gap-1.5">
          <span className="flex h-5 shrink-0 items-center"><RunStateGlyph state={state} size="sm" /></span>
          <span role="status" title={NAMES_AUTO_CHECK.has(stage) ? t('card.check.what') : undefined} className="min-w-0 break-words" data-testid="spec-intent-state-words">{words}</span>
        </span>
        {children}
      </div>
      {failed && <p className="pl-5 text-caption text-muted-foreground" data-testid="spec-intent-failed-why">{failed}</p>}
      {!looked && <p className="pl-5 text-body text-muted-foreground">{t('card.state.notLooked')}</p>}
    </div>
  )
}
// It takes no more height than the words beside it: what comes under them stays where it is when it comes and goes.
const ACTION = cn(QUIET, '-mx-1.5 -my-0.5')
/** Something that can be done about how it stands. */
export function StateAction({ busy, label, title, testId, onClick }: { busy: boolean; label: string; title?: string; testId: string; onClick: () => void }) {
  return <button type="button" disabled={busy} title={title} data-testid={testId} onClick={onClick} className={`${ACTION} text-foreground`}>{busy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}{label}</button>
}

export function CardState({ projectId, record, view, kept, turnRunning, readOnly, onChanged }: { projectId: string; record: SpecRecord; view: IntentView; /** A yes that waits for it to be read. */ kept?: KeptYes | null; /** The agent of its conversation is at work. */ turnRunning: boolean; readOnly: boolean; onChanged: () => void }) {
  const { t } = useTranslation('specPanel')
  const acts = useActs()
  // It answers when the whole reading is over: what they do on the card meanwhile does not wait for it.
  const again = useSpecAction(onChanged)
  const isLooking = turnRunning && isBlank(record)
  const isAuto = record.autoCheck?.state === 'running'
  const words = isLooking ? t('card.state.looking') : `${stageWords(t, view, record)}${view.small ? ` · ${t('card.small.name')}` : ''}`
  const canCheck = !readOnly && !isLooking && !isAuto
  const action = (name: string, label: string, testId: string, act: () => Promise<unknown>, title?: string) => <StateAction busy={acts.busy === name} label={label} title={title} testId={testId} onClick={() => void acts.act(name, act)} />
  return (
    <StateLine stage={isLooking ? 'looking' : view.stage} state={isLooking || isAuto ? 'working' : STAGE_STATE[view.stage]} words={words} looked={view.looked || view.stage === 'checking' || isLooking}
      failed={view.stage === 'failed' && !isLooking ? failedWords(t, record.reading?.detail ? record.reading : { detail: record.autoCheck?.detail }, kept) : undefined}>
      {isAuto && !readOnly && action('stop-auto-check', t('autoCheck.stop'), 'spec-auto-check-stop', () => specApi.stopAutoCheck(projectId, record.id))}
      {canCheck && view.stage === 'failed' && <StateAction busy={again.busy !== null} label={t('card.retry')} testId="spec-intent-check" onClick={() => void again.run('check', () => specApi.check(projectId, record.id))} />}
      {canCheck && view.stage === 'unread' && action('auto-check', t('card.check.run'), 'spec-auto-check', () => specApi.autoCheck(projectId, record.id), t('autoCheck.explain'))}
      {!readOnly && !isLooking && (view.small || (record.small?.by === 'person' && !record.small.on)) && (
        <button type="button" data-testid="spec-intent-small" onClick={() => acts.change({ small: !view.small })} className={ACTION}>{t(view.small ? 'card.small.full' : 'card.small.back')}</button>
      )}
    </StateLine>
  )
}
