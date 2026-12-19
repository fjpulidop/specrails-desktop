import { useTranslation } from 'react-i18next'
import { cn } from '../../../lib/utils'
import type { TicketStatus } from '../../../types'
import { LiveDot } from '../../../components/ui/live-dot'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import { runStateLook } from '../../../components/ui/run-state/run-state'

// ─── Config ───────────────────────────────────────────────────────────────────

interface StatusConfig {
  dotClass: string
  textClass: string
  /** i18n key (resolved with the `specs` namespace as default). */
  labelKey: string
  pulsing: boolean
}

const STATUS_CONFIG: Record<TicketStatus, StatusConfig> = {
  draft: {
    dotClass: 'bg-accent-secondary/60',
    textClass: 'text-accent-secondary',
    labelKey: 'common:status.draft',
    pulsing: false,
  },
  todo: {
    dotClass: 'bg-muted-foreground/70',
    textClass: 'text-muted-foreground',
    labelKey: 'status.todo',
    pulsing: false,
  },
  in_progress: {
    dotClass: runStateLook('working').dot,
    textClass: 'text-foreground font-semibold',
    labelKey: 'status.inProgress',
    pulsing: true,
  },
  on_review: {
    dotClass: runStateLook('review').dot,
    textClass: runStateLook('review').text,
    labelKey: 'status.onReview',
    pulsing: false,
  },
  done: {
    dotClass: runStateLook('done').dot,
    textClass: runStateLook('done').text,
    labelKey: 'status.done',
    pulsing: false,
  },
  cancelled: {
    dotClass: runStateLook('stopped').dot,
    textClass: runStateLook('stopped').text,
    labelKey: 'status.cancelled',
    pulsing: false,
  },
}

// ─── TicketStatusDot ──────────────────────────────────────────────────────────

/**
 * Small animated dot or icon representing ticket status.
 * Used inline within list rows, cards, and post-its.
 */
interface TicketStatusDotProps {
  status: TicketStatus
  className?: string
  /** Set false to render the in-progress dot static (nothing is moving). */
  pulsing?: boolean
}

export function TicketStatusDot({ status, className, pulsing = true }: TicketStatusDotProps) {
  const { t } = useTranslation('specs')
  const cfg = STATUS_CONFIG[status]

  // A finished or cancelled spec shows its state's glyph (CheckCircle2 / CircleSlash).
  if (status === 'done' || status === 'cancelled') {
    return (
      <RunStateGlyph
        state={status === 'done' ? 'done' : 'stopped'}
        size="sm"
        className={className}
        label={t(cfg.labelKey)}
      />
    )
  }

  if (cfg.pulsing && pulsing) {
    return (
      <LiveDot
        size="md"
        dotClassName={cfg.dotClass}
        className={className}
        aria-label={t('status.inProgress')}
      />
    )
  }

  return (
    <span
      className={cn('inline-flex rounded-full h-2.5 w-2.5 shrink-0', cfg.dotClass, className)}
      aria-label={t(cfg.labelKey)}
    />
  )
}

// ─── TicketStatusBadge ────────────────────────────────────────────────────────

