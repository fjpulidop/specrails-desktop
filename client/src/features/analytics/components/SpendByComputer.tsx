import { useTranslation } from 'react-i18next'
import type { Spent, SpentElsewhere } from '../../../types'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import type { ComputersShown } from '../lib/elsewhere'
import { CostValue } from './CostValue'
import { InfoHint } from './InfoHint'

interface Props {
  /** What this computer spent. */
  here: Pick<Spent, 'costUsd' | 'estimatedCostUsd' | 'count' | 'unpricedCount'>
  elsewhere: Pick<SpentElsewhere, 'computers'>
}

/** Whose the total above it is: this computer first, then the others, the costliest before. */
export function SpendByComputer({ here, elsewhere }: Props) {
  const { t } = useTranslation('analytics')
  const rows = [{ ...here, id: 'here', label: t('computers.here'), hint: undefined }, ...elsewhere.computers.map((computer) => ({ ...computer, label: computer.here ? t('computers.hereBefore') : computer.name || t('computers.another'), hint: computer.here ? t('computers.hereBeforeHint') : undefined }))]
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-label" aria-label={t('computers.title')} data-testid="spend-by-computer">
      {rows.map(({ id, label, hint, costUsd, estimatedCostUsd, count, unpricedCount }) => (
        <li key={id} className="inline-flex min-w-0 max-w-full items-center gap-1.5 num" data-testid="spend-of-computer">
          <span className="truncate text-muted-foreground" title={label}>{label}</span>
          {hint && <InfoHint testId="spend-computer-before">{hint}</InfoHint>}
          <CostValue usd={costUsd} estimated={estimatedCostUsd > 0} unavailable={count > 0 && unpricedCount === count} className="font-medium text-foreground" />
        </li>
      ))}
    </ul>
  )
}

/** Shown only while another computer spent something, in the period or in the one it is compared with: without one there is nothing to choose. */
export function ComputersFilter({ value, onChange }: { value: ComputersShown; onChange(value: ComputersShown): void }) {
  const { t } = useTranslation('analytics')
  return <SegmentedControl value={value} onChange={onChange} label={t('computers.label')} options={[{ value: 'all', label: t('computers.all'), testId: 'computers-all' }, { value: 'here', label: t('computers.here'), testId: 'computers-here' }]} />
}
