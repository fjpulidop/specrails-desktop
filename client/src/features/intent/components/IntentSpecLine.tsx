// ─── The pre-hand-off and the living spec on the hand-off card ────────────────
// Quiet lines that say, right when the person decides to hand off, what the
// hand-off will find: whether its own checks pass on the work as it is, and
// where the Intent's OpenSpec change stands. They render nothing until a
// pre-hand-off ran or Specrails keeps the spec, so by default the card is as before.
import { useTranslation } from 'react-i18next'
import { checksStatusLine, specStatusLines } from '../lib/intent-api'
import { useIntentSpec } from '../lib/use-intent-spec'

export function IntentSpecLine({ projectId, flowId }: { projectId: string; flowId: string }) {
  const { t } = useTranslation('agent')
  const { status, busy, check } = useIntentSpec(projectId, flowId, 'card')
  const checks = checksStatusLine(status)
  const lines = specStatusLines(status)
  if (!checks && !lines.headline) return null
  const running = status?.checking === true || status?.state === 'syncing'
  const failed = status?.checks?.verdict === 'failed' && !status.checking
  return (
    <div data-testid="flow-hand-off-spec" className="space-y-0.5 text-label leading-4 text-muted-foreground">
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
      {!running && (
        <button type="button" data-testid="flow-hand-off-spec-sync" className="underline underline-offset-2 hover:text-foreground disabled:opacity-60" onClick={check} disabled={busy}>
          {t('flow.spec.checkNow')}
        </button>
      )}
    </div>
  )
}
