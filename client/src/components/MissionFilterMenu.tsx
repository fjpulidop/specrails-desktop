import { Check, ListFilter } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu'

/** Which missions the sidebar lists: every current one, only those working now, or the archived. */
export type MissionFilter = 'all' | 'active' | 'archived'
export const MISSION_FILTERS: readonly MissionFilter[] = ['all', 'active', 'archived']

/**
 * The sidebar's one mission filter: an icon that opens the three choices. "All"
 * is the resting state; any other choice keeps the icon lit (and dotted), so a
 * filtered list never passes for the whole one.
 */
export function MissionFilterMenu({ value, onChange }: { value: MissionFilter; onChange: (filter: MissionFilter) => void }) {
  const { t } = useTranslation('nav')
  const filtered = value !== 'all'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="mission-filter"
        aria-label={filtered ? t('missionFilter.labelActive', { filter: t(`missionFilter.${value}`) }) : t('missionFilter.label')}
        title={filtered ? t('missionFilter.labelActive', { filter: t(`missionFilter.${value}`) }) : t('missionFilter.label')}
        data-filtered={filtered || undefined}
        className={cn(
          'relative flex h-6 w-6 items-center justify-center rounded-md transition-colors',
          filtered ? 'bg-muted text-foreground hover:bg-muted' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 focus-visible:ring-0',
        )}
      >
        <ListFilter aria-hidden className="h-3.5 w-3.5" />
        {filtered && <span aria-hidden data-testid="mission-filter-dot" className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-foreground ring-2 ring-background" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={t('missionFilter.label')} className="w-60">
        {MISSION_FILTERS.map((filter) => (
          <DropdownMenuItem
            key={filter}
            role="menuitemradio"
            aria-checked={value === filter}
            data-testid={`mission-filter-${filter}`}
            onSelect={() => onChange(filter)}
            className="gap-2"
          >
            <Check aria-hidden className={cn('h-3.5 w-3.5 shrink-0', value === filter ? 'opacity-100' : 'opacity-0')} />
            <span className="flex min-w-0 flex-col">
              <span className="text-foreground">{t(`missionFilter.${filter}`)}</span>
              <span className="text-caption text-muted-foreground">{t(`missionFilter.hint.${filter}`)}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
