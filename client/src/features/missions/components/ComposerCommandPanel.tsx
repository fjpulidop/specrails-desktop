import { useTranslation } from 'react-i18next'
import { SquareSlash, X } from 'lucide-react'
import { keyboardLabel } from '../../../lib/keyboard-label'
import { formatUsd } from '../../analytics/lib/format'
import { Kbd } from '../../../components/ui/kbd'
import { useMissionCost } from '../lib/mission-cost'
import { SLASH_COMMANDS } from '../lib/slash-commands'
import { COMPOSER_SHORTCUTS } from '../lib/composer-keys'
import { CostBreakdownDetails } from './CostBreakdownDetails'

/** What a slash command printed above the composer (nothing is sent to the agent). */
export type ComposerPanelView = { kind: 'help' } | { kind: 'cost'; conversationId: string }

/**
 * The output of a local slash command (`/help`, `/cost`), shown above the
 * composer like a terminal prints a command's result: never a message, never
 * persisted. Esc in the composer or × closes it.
 */
export function ComposerCommandPanel({ view, onClose }: { view: ComposerPanelView; onClose: () => void }) {
  const { t } = useTranslation('agent')
  const title = view.kind === 'help' ? t('slash.help.title') : t('slash.cost.title')
  return (
    <section
      aria-label={title}
      data-testid={`composer-panel-${view.kind}`}
      className="mb-1.5 max-h-80 overflow-y-auto rounded-card border border-border/60 bg-card px-3 py-2 text-label shadow-1"
    >
      <div className="mb-1.5 flex items-center gap-2">
        <SquareSlash className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h3 className="min-w-0 flex-1 truncate text-label font-medium text-foreground">{title}</h3>
        <span className="hidden text-caption text-muted-foreground sm:inline">{t('slash.panelHint')}</span>
        <button type="button" onClick={onClose} aria-label={t('slash.close')} title={t('slash.close')}
          className="-my-1 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary">
          <X className="h-3 w-3" />
        </button>
      </div>
      {view.kind === 'help' ? <HelpBody /> : <CostBody conversationId={view.conversationId} />}
    </section>
  )
}

function HelpBody() {
  const { t } = useTranslation('agent')
  return (
    <div className="grid gap-3 @min-[560px]:grid-cols-2">
      <div>
        <h4 className="pb-1 text-caption font-medium uppercase tracking-wide text-muted-foreground">{t('slash.help.commands')}</h4>
        <dl className="space-y-1">
          {SLASH_COMMANDS.map((command) => (
            <div key={command.id} className="flex min-w-0 items-baseline gap-2">
              <dt className="shrink-0 font-mono text-foreground">
                {command.names.map((name) => `/${name}`).join(' · ')}
                {command.arg && <span className="text-muted-foreground"> {t(`slash.arg.${command.arg}`)}</span>}
              </dt>
              <dd className="min-w-0 text-muted-foreground">{t(`slash.${command.id}.description`)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-caption text-muted-foreground">{t('slash.help.passthrough')}</p>
      </div>
      <div className="space-y-3">
        <div>
          <h4 className="pb-1 text-caption font-medium uppercase tracking-wide text-muted-foreground">{t('slash.help.keys')}</h4>
          <dl className="space-y-1">
            {COMPOSER_SHORTCUTS.map((shortcut) => (
              <div key={shortcut.keys} className="flex items-baseline gap-2">
                <dt className="w-14 shrink-0"><Kbd>{keyboardLabel(shortcut.keys)}</Kbd></dt>
                <dd className="min-w-0 text-muted-foreground">{t(shortcut.labelKey)}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h4 className="pb-1 text-caption font-medium uppercase tracking-wide text-muted-foreground">{t('slash.help.mentions')}</h4>
          <p className="text-muted-foreground">{t('slash.help.mentionsBody')}</p>
        </div>
      </div>
    </div>
  )
}

function CostBody({ conversationId }: { conversationId: string }) {
  const { t } = useTranslation('agent')
  const cost = useMissionCost(conversationId, true)
  if (!cost) return <p role="status" className="text-muted-foreground">{t('slash.cost.loading')}</p>
  return (
    <div className="space-y-2">
      <div className="flex items-baseline gap-2">
        <span className="text-title tabular-nums text-foreground">{formatUsd(cost.costUsd)}</span>
        <span className="text-muted-foreground">{t('slash.cost.turns', { count: cost.turns })}</span>
      </div>
      {cost.unpricedTurns > 0 && <p className="text-caption text-muted-foreground">{t('slash.cost.unpriced', { count: cost.unpricedTurns })}</p>}
      <CostBreakdownDetails costUsd={cost.costUsd} breakdown={cost.breakdown} metrics={cost.metrics} />
    </div>
  )
}
