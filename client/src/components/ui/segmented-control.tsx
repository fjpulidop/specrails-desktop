import { cn } from '../../lib/utils'

interface SegmentedOption<T extends string> {
  value: T
  label: string
  /** How many things are behind it. */
  count?: number
  testId?: string
}

/**
 * The one in-panel view switch: text labels, a hairline track and a neutral
 * selected segment. Primary stays reserved for actions, so a mode switch never
 * reads as a call to action.
 */
export function SegmentedControl<T extends string>({ value, options, onChange, label, stretch = false, className }: {
  value: T
  options: readonly SegmentedOption<T>[]
  onChange(value: T): void
  /** Accessible name for the group. */
  label?: string
  /** The options share the whole width, as the tabs of a panel. */
  stretch?: boolean
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn(stretch ? 'flex' : 'inline-flex', 'shrink-0 items-center gap-0.5 rounded-control border border-border p-0.5', className)}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          data-testid={option.testId}
          className={cn(stretch && 'min-w-0 flex-1 justify-center', 'inline-flex h-6 items-center rounded-[calc(var(--radius-control)-2px)] px-2 text-label text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:text-foreground')}
        >
          {option.label}{option.count !== undefined && <span className="num ml-1.5 text-caption text-muted-foreground">{option.count}</span>}
        </button>
      ))}
    </div>
  )
}
