import { useTranslation } from 'react-i18next'
import type { LocalTicket } from '../../../types'

/**
 * The breadcrumb of a Spec that belongs to an epic, shown in its document:
 * it points back to the epic and says which step of the family this one is.
 */
interface EpicBreadcrumbProps {
  epic: LocalTicket
  childExecutionOrder: number | null
  totalChildren: number
  onOpenEpic: () => void
}

export function EpicBreadcrumb({ epic, childExecutionOrder, totalChildren, onOpenEpic }: EpicBreadcrumbProps) {
  const { t } = useTranslation('activity')
  return (
    <div
      className="flex items-center gap-2 rounded-md border border-accent-secondary/30 bg-accent-secondary/10 px-3 py-1.5 text-xs"
      data-testid="epic-breadcrumb"
    >
      <button
        type="button"
        onClick={onOpenEpic}
        className="text-accent-secondary hover:underline font-medium"
      >
        ← {epic.title}
      </button>
      {childExecutionOrder != null && totalChildren > 0 && (
        <span className="text-muted-foreground">
          {t('epicChildren.step', { order: childExecutionOrder, total: totalChildren })}
        </span>
      )}
    </div>
  )
}
