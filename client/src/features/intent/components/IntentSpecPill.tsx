// ─── The Scribe pill on the Intent strip ──────────────────────────────────────
// Everything Specrails notes about the Intent before its hand-off lives here, out
// of the conversation: what the hand-off's own checks say on the work as it is,
// what the OpenSpec change still misses, and the runs that found it. The agent
// reads none of it until its own pre-hand-off, or until the person hands it over.
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleAlert, ClipboardCheck, Loader2 } from 'lucide-react'
import { HoverPopover } from '../../../components/ui/hover-popover'
import { cn } from '../../../lib/utils'
import { checksStatusLine, specByRepository, specOpenCount, specStatusLines, type IntentPreHandOffChecks, type IntentSpecEntry } from '../lib/intent-api'
import { useIntentSpec } from '../lib/use-intent-spec'

const clock = (iso: string) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }
const HISTORY_SHOWN = 5

export function IntentSpecPill({ projectId, flowId, active }: { projectId: string; flowId: string; active: boolean }) {
  return <IntentSpecPillView live={useIntentSpec(projectId, flowId, 'pill')} active={active} />
}

/** The pill over a status somebody else already follows (the Intent strip reads it for its hand-off control too). */
export function IntentSpecPillView({ live, active }: { live: ReturnType<typeof useIntentSpec>; active: boolean }) {
  const { t } = useTranslation('agent')
  const { status, busy, check, tellAgent } = live
  const [told, setTold] = useState<'sent' | 'nothing' | null>(null)
  if (!status) return null
  const running = status.checking || status.state === 'syncing'
  const open = specOpenCount(status)
  const checks = checksStatusLine(status)
  const spec = specStatusLines(status)
  const ran = !!status.checks || !!status.health || !!status.review
  const tone = running ? 'running' : open > 0 ? 'open' : ran ? 'clean' : 'idle'
  const Icon = running ? Loader2 : open > 0 ? CircleAlert : ran ? Check : ClipboardCheck
  const health = status.health
  // A multi-repository Intent: commands and files are told apart by repository.
  const byRepository = specByRepository(status)
  const commandRow = (command: IntentPreHandOffChecks['commands'][number]) => (
    <li key={`${command.repositoryId ?? ''}:${command.command}`} data-testid="flow-spec-command" data-ok={command.ok}>
      <span className={cn('font-mono', command.ok ? 'text-muted-foreground' : 'text-foreground')}>{command.ok ? '✓' : '✗'} {command.command}</span>
      {command.seconds !== null && <span className="tabular-nums text-muted-foreground"> · {t('flow.spec.historySeconds', { count: command.seconds })}</span>}
      {command.failures.slice(0, 6).map((failure) => <p key={failure} className="break-words pl-4 text-muted-foreground">{failure}</p>)}
    </li>
  )
  const entryLabel = (entry: IntentSpecEntry) => [
    t(entry.automatic ? 'flow.spec.historyCheckpoint' : entry.kind === 'pre-hand-off' ? 'flow.spec.historyCheck' : 'flow.spec.historySync'),
    entry.checks ? t(`flow.spec.verdict.${entry.checks}`) : entry.state === 'integrated' ? null : t('flow.spec.historyState', { state: entry.state.replace('_', ' ') }),
    entry.seconds === null ? null : t('flow.spec.historySeconds', { count: entry.seconds }),
    entry.costUsd ? `$${entry.costUsd.toFixed(2)}` : null,
  ].filter(Boolean).join(' · ')
  return (
    <HoverPopover
      label={t('flow.spec.pillTitle')}
      description={t('flow.spec.pillDescription')}
      testId="flow-spec-popover"
      width={360}
      onOpenChange={(isOpen) => { if (!isOpen) setTold(null) }}
      trigger={
        <button
          type="button"
          aria-label={t('flow.spec.pillOpen')}
          data-testid="flow-spec-pill"
          data-tone={tone}
          className={cn('inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
            tone === 'open' ? 'text-accent-warning' : 'text-muted-foreground')}
        >
          <Icon className={cn('h-3.5 w-3.5', running && 'animate-spin motion-reduce:animate-none')} aria-hidden />
          <span>{t('flow.spec.pill')}</span>
          {!running && open > 0 && <span className="tabular-nums" data-testid="flow-spec-pill-count">{open}</span>}
        </button>
      }
    >
      <div className="space-y-2.5 text-xs" data-testid="flow-spec-panel">
        <div>
          <h3 className="text-label font-medium text-foreground">{t('flow.spec.pillTitle')}</h3>
          <p className="text-caption text-muted-foreground">{t('flow.spec.pillDescription')}</p>
        </div>

        <section className="space-y-1" data-testid="flow-spec-panel-checks">
          <h4 className="font-medium text-foreground">{t('flow.spec.sectionChecks')}</h4>
          <p className={status.checks?.verdict === 'failed' && !status.checking ? 'text-accent-warning' : 'text-muted-foreground'}>
            {checks ? t(`flow.spec.${checks.key}`, checks.values ?? {}) : t('flow.spec.checksNever')}
          </p>
          {/* The person's machine changed: said in plain sight, with the command used. */}
          {status.checks?.installed && status.checks.installed.length > 0 && (
            <div data-testid="flow-spec-installed">
              <p className="text-foreground">{t('flow.spec.installed')}</p>
              <ul className="pl-4">{status.checks.installed.map((item) => <li key={item} className="break-words font-mono text-muted-foreground">{item}</li>)}</ul>
            </div>
          )}
          {status.checks && !status.checking && byRepository && (
            <div className="space-y-1.5">
              {byRepository.map((group) => (
                <div key={group.id || 'other'} data-testid="flow-spec-repository" data-repository-id={group.id}>
                  <p className="font-medium text-foreground" data-testid="flow-spec-repository-name">{group.name || t('flow.spec.repoOther')}</p>
                  <ul className="space-y-1 pl-2">
                    {group.commands.map(commandRow)}
                    {group.commands.length === 0 && <li className={group.uncovered ? 'text-accent-warning' : 'text-muted-foreground'} data-testid="flow-spec-repository-empty">{t(group.uncovered ? 'flow.spec.repoNoChecks' : 'flow.spec.repoNotRun')}</li>}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {status.checks && !status.checking && !byRepository && (
            <ul className="space-y-1">
              {status.checks.commands.map(commandRow)}
              {status.checks.commands.length === 0 && status.checks.summary && <li className="text-muted-foreground">{status.checks.summary}</li>}
            </ul>
          )}
        </section>

        {(spec.headline || health) && (
          <section className="space-y-1" data-testid="flow-spec-panel-spec">
            <h4 className="font-medium text-foreground">{t('flow.spec.sectionSpec')}</h4>
            {spec.headline && <p className="text-muted-foreground">{t(`flow.spec.${spec.headline.key}`, spec.headline.values ?? {})}</p>}
            {health && health.requirements.untested.length > 0 && (
              <div>
                <p className="text-accent-warning">{t('flow.spec.missUntested', { count: health.requirements.untested.length })}</p>
                <ul className="pl-4 font-mono text-muted-foreground">{health.requirements.untested.slice(0, 8).map((item) => <li key={item.id}>{item.id}</li>)}</ul>
              </div>
            )}
            {health && (health.requirements.unknownTags ?? 0) > 0 && <p className="text-accent-warning">{t('flow.spec.missTags', { count: health.requirements.unknownTags ?? 0 })}</p>}
            {health && health.decisions.missing.length > 0 && (
              <div>
                <p className="text-accent-warning">{t('flow.spec.missDecisions', { count: health.decisions.missing.length })}</p>
                <ul className="pl-4 text-muted-foreground">{health.decisions.missing.slice(0, 6).map((item) => <li key={item.id}><span className="font-mono">{item.id}</span> {item.text}</li>)}</ul>
              </div>
            )}
            {health && health.files.unexplained.length > 0 && (
              <div>
                <p className="text-accent-warning">{t('flow.spec.missFiles', { count: health.files.unexplained.length })}</p>
                {byRepository
                  ? byRepository.filter((group) => group.unexplained.length > 0).map((group) => (
                    <div key={group.id || 'other'} className="pl-2" data-testid="flow-spec-repository-files" data-repository-id={group.id}>
                      <p className="text-foreground">{group.name || t('flow.spec.repoOther')}</p>
                      <ul className="pl-2 font-mono text-muted-foreground">{group.unexplained.slice(0, 6).map((file) => <li key={file} className="truncate">{file}</li>)}</ul>
                    </div>
                  ))
                  : <ul className="pl-4 font-mono text-muted-foreground">{health.files.unexplained.slice(0, 6).map((file) => <li key={file} className="truncate">{file}</li>)}</ul>}
              </div>
            )}
          </section>
        )}

        {status.review && !running && (
          <section className="space-y-1" data-testid="flow-spec-panel-review">
            <h4 className="font-medium text-foreground">{t('flow.spec.sectionReview')}</h4>
            <p className={status.review.issues.length ? 'text-accent-warning' : 'text-muted-foreground'}>
              {status.review.issues.length ? t('flow.spec.reviewIssues', { count: status.review.issues.length }) : t('flow.spec.reviewClean')}
              {status.review.score !== null && <span className="tabular-nums text-muted-foreground"> · {status.review.score}/100</span>}
            </p>
            {(status.review.judged ?? 0) > 0 && <p className="tabular-nums text-muted-foreground" data-testid="flow-spec-review-coverage">{t('flow.spec.reviewJudged', { count: status.review.judged, weak: status.review.notDemonstrated?.length ?? 0 })}</p>}
            {status.review.issues.length > 0 && (
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                {status.review.issues.slice(0, 8).map((issue) => <li key={issue} className="break-words" data-testid="flow-spec-review-issue">{issue}</li>)}
              </ol>
            )}
          </section>
        )}

        {status.history.length > 0 && (
          <section className="space-y-1" data-testid="flow-spec-panel-history">
            <h4 className="font-medium text-foreground">{t('flow.spec.sectionHistory')}</h4>
            <ul className="space-y-0.5 text-muted-foreground">
              {status.history.slice(0, HISTORY_SHOWN).map((entry) => (
                <li key={entry.ref} className="tabular-nums" data-testid="flow-spec-history-entry"><span>{clock(entry.at)}</span> · {entryLabel(entry)}</li>
              ))}
            </ul>
          </section>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2">
          <button type="button" data-testid="flow-spec-check" className="font-medium text-foreground underline underline-offset-2 disabled:opacity-60" onClick={check} disabled={busy || running || !active}>
            {running ? t('flow.spec.checkRunning') : t('flow.spec.checkNow')}
          </button>
          <button
            type="button"
            data-testid="flow-spec-tell-agent"
            className="text-foreground underline underline-offset-2 disabled:opacity-60"
            disabled={busy || running || !active || !ran}
            onClick={() => { void tellAgent().then((answer) => setTold(answer?.sent ? 'sent' : 'nothing')) }}
          >
            {t('flow.spec.tellAgent')}
          </button>
          {told && <span role="status" data-testid="flow-spec-told" className="text-muted-foreground">{t(told === 'sent' ? 'flow.spec.toldAgent' : 'flow.spec.nothingToTell')}</span>}
        </div>
      </div>
    </HoverPopover>
  )
}
