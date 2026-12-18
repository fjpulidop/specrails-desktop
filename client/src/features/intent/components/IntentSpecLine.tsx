// ─── The pre-hand-off and the living spec on the hand-off card ────────────────
// Quiet lines that say, right when the person decides to hand off, what the
// hand-off will find: whether its own checks pass on the work as it is (or that
// nobody ran them on it yet, with a way to run them first), and where the
// Intent's OpenSpec change stands. Nothing is shown while the status cannot be read.
import { useTranslation } from 'react-i18next'
import { checksStatusLine, specStatusLines } from '../lib/intent-api'
import { useIntentSpec } from '../lib/use-intent-spec'

export function IntentSpecLine({ projectId, flowId }: { projectId: string; flowId: string }) {
  const { t } = useTranslation('agent')
  const { status, busy, check } = useIntentSpec(projectId, flowId, 'card')
  const checks = checksStatusLine(status)
  const lines = specStatusLines(status)
  if (!status) return null
  const running = status?.checking === true || status?.state === 'syncing'
  const failed = status?.checks?.verdict === 'failed' && !status.checking
  return (
    <div data-testid="flow-hand-off-spec" className="space-y-0.5 text-label leading-4 text-muted-foreground">
      {!checks && <p data-testid="flow-hand-off-checks" className="text-accent-warning">{t('flow.spec.checksNotRun')}</p>}
      {checks && (
        <p className="tabular-nums">
          <span data-testid="flow-hand-off-checks" className={failed ? 'text-accent-warning' : undefined}>{t(`flow.spec.${checks.key}`, checks.values ?? {})}</span>
          {failed && status?.checks?.commands.find((command) => !command.ok) && <span data-testid="flow-hand-off-checks-failing"> · {status.checks.commands.find((command) => !command.ok)!.command}</span>}
        </p>
      )}
      {lines.headline && <p className="tabular-nums" data-testid="flow-hand-off-spec-headline">{t(`flow.spec.${lines.headline.key}`, lines.headline.values ?? {})}</p>}
      {lines.misses.length > 0 && (
        <p data-testid="flow-hand-off-spec-misses" className="tabular-nums text-accent-warning">
          {t('flow.spec.misses')}{' '}
          {lines.misses.map((miss) => t(`flow.spec.${miss.key}`, { count: miss.count })).join(' · ')}
        </p>
      )}
      {status.review && status.review.issues.length > 0 && !running && <p data-testid="flow-hand-off-review" className="text-accent-warning">{t('flow.spec.reviewIssues', { count: status.review.issues.length })}</p>}
      {!running && (
        <button type="button" data-testid="flow-hand-off-spec-sync" className="underline underline-offset-2 hover:text-foreground disabled:opacity-60" onClick={check} disabled={busy}>
          {t('flow.spec.checkNow')}
        </button>
      )}
    </div>
  )
}
