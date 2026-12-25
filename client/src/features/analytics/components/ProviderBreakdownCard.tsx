import { Trans, useTranslation } from 'react-i18next'
import type { ByProviderEntry, SpendingResponse } from '../types/spending'
import { formatUsd } from '../lib/format'
import { Skeleton } from '../../../components/ui/skeleton'
import { InfoHint } from './InfoHint'

interface Props {
  data: SpendingResponse | null
  loading: boolean
  /** Providers configured (and not known unavailable) for the project. When
   *  given, a provider outside it only shows if it has activity in the window. */
  configuredProviders?: readonly string[]
}

const PROVIDER_LABEL: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  kimi: 'Kimi',
}

const PROVIDER_ACCENT: Record<string, string> = {
  claude: 'bg-accent-info',
  codex: 'bg-accent-highlight',
  gemini: 'bg-accent-success',
  kimi: 'bg-accent-secondary',
}

function fmtUsd(v: number): string {
  return formatUsd(v)
}

function providerLabel(id: string): string {
  return PROVIDER_LABEL[id] ?? id
}

function providerAccent(id: string): string {
  return PROVIDER_ACCENT[id] ?? 'bg-accent-secondary'
}

export function ProviderBreakdownCard({ data, loading, configuredProviders }: Props) {
  const { t } = useTranslation('analytics')
  if (loading && !data) {
    return <Skeleton className="h-32" />
  }
  // Never an empty row for a provider the project no longer has configured;
  // one with activity in the window still shows so the totals reconcile.
  const providers = (data?.byProvider ?? []).filter((p) =>
    !configuredProviders || configuredProviders.includes(p.provider) || p.count > 0)
  if (!data || providers.length === 0) {
    // Single-provider projects (or empty datasets) skip this widget — the
    // Hero already shows the totals, and adding "1 provider: claude" is
    // visual noise.
    return null
  }
  // Don't render the card on projects that only ever invoke one provider.
  if (providers.length === 1) return null

  const total = providers.reduce(
    (acc, p) => acc + p.costUsd + p.estimatedCostUsd,
    0,
  )
  const hasUnpriced = providers.some((p) => {
    if (typeof p.unpricedCount === 'number') return p.unpricedCount > 0
    // Legacy-server fallback: before exact coverage counters existed, a
    // provider with runs and no authoritative/estimated value was the only
    // signal available.
    return p.count > 0 && p.costUsd === 0 && p.estimatedCostUsd === 0
  })

  return (
    <div className="rounded-xl border border-border/50 bg-card/40 p-4">
      <div className="flex items-baseline justify-between mb-3">
        <div className="flex items-center gap-1.5">
          <h2 className="text-title">{t('providerCard.title')}</h2>
          <InfoHint>
            <Trans
              ns="analytics"
              i18nKey="providerCard.description"
              components={{ tilde: <span className="font-medium" /> }}
            />
          </InfoHint>
        </div>
      </div>

      {total === 0 && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {hasUnpriced ? <>{t('providerCard.costUnavailable')}<InfoHint>{t('providerCard.costUnavailableTooltip')}</InfoHint></> : t('providerCard.noCost')}
        </div>
      )}
      {total > 0 && (
        <>
          <div className="h-2 w-full rounded-full overflow-hidden bg-background-deep flex mb-3">
            {providers.map((p) => {
              const sum = p.costUsd + p.estimatedCostUsd
              const pct = total > 0 ? (sum / total) * 100 : 0
              if (pct === 0) return null
              // Mirror the legend row: prefix `~` for estimated-only providers
              // so the bar-segment tooltip carries the same trust signal.
              const allEstimated = p.costUsd === 0 && p.estimatedCostUsd > 0
              const value = `${allEstimated ? '~' : ''}${fmtUsd(sum)}`
              return (
                <div
                  key={p.provider}
                  className={`h-full ${providerAccent(p.provider)}`}
                  style={{ width: `${pct}%` }}
                  title={t('providerCard.segmentTitle', { label: providerLabel(p.provider), value, count: p.count })}
                />
              )
            })}
          </div>
        </>
      )}
      {/* As many columns as fit in the card, which shares its row: the window says nothing of the room there is. */}
      <div className={`grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2 ${total > 0 ? '' : 'mt-3'}`}>
        {providers.map((p) => (
          <ProviderRow key={p.provider} entry={p} />
        ))}
      </div>
    </div>
  )
}

function ProviderRow({ entry }: { entry: ByProviderEntry }) {
  const { t } = useTranslation('analytics')
  const sum = entry.costUsd + entry.estimatedCostUsd
  const allEstimated = entry.costUsd === 0 && entry.estimatedCostUsd > 0
  const unpricedCount = entry.unpricedCount
    ?? (entry.count > 0 && entry.costUsd === 0 && entry.estimatedCostUsd === 0
      ? entry.count
      : 0)
  const pricedCount = entry.pricedCount ?? Math.max(0, entry.count - unpricedCount)
  const costUnavailable = entry.count > 0 && unpricedCount > 0 && pricedCount === 0
  const costPartiallyUnavailable = pricedCount > 0 && unpricedCount > 0
  return (
    <div className="flex items-center gap-2.5 rounded-md border border-border/30 px-2.5 py-1.5">
      <span className={`w-2 h-2 rounded-full shrink-0 ${providerAccent(entry.provider)}`} />
      <span className="text-label">{providerLabel(entry.provider)}</span>
      <span className="text-caption text-muted-foreground num">
        {t('runs', { count: entry.count })}
      </span>
      {costUnavailable ? (
        <span
          className="ml-auto text-label text-muted-foreground"
          title={t('providerCard.costUnavailableTooltip')}
        >
          {t('providerCard.costUnavailable')}
        <span className="sr-only"> ({t('providerCard.costUnavailableTooltip')})</span></span>
      ) : (
        <span
          className="ml-auto text-label num"
          title={costPartiallyUnavailable ? t('providerCard.costPartiallyUnavailableTooltip') : undefined}
        >
          {allEstimated ? '~' : ''}{fmtUsd(sum)}
          {costPartiallyUnavailable && (
            <span className="ml-1 font-normal text-muted-foreground">
              {t('providerCard.costPartiallyUnavailable', { count: unpricedCount })}
            </span>
          )}
        {(costPartiallyUnavailable ? t('providerCard.costPartiallyUnavailableTooltip') : undefined) ? <span className="sr-only"> ({costPartiallyUnavailable ? t('providerCard.costPartiallyUnavailableTooltip') : undefined})</span> : null}</span>
      )}
    </div>
  )
}
