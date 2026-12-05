import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../lib/utils'

interface PanelChevronButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Whether the panel is currently open (selects the open or closed icon). */
  isOpen: boolean
}

/**
 * Bottom terminal panel toggle. The StatusBar renders a single instance in every
 * panel visibility so the toggle never moves; only a surface without a StatusBar
 * (a native mission window) renders one in the panel's top bar. The closed and
 * open states use distinct panel-bottom icons (empty vs filled lower region) so
 * the state reads at a glance without hover or tooltip.
 */
export const PanelChevronButton = forwardRef<HTMLButtonElement, PanelChevronButtonProps>(
  function PanelChevronButton({ isOpen, className, ...rest }, ref) {
    const { t } = useTranslation('terminal')
    const label = isOpen ? t('panelChevron.collapse') : t('panelChevron.expand')
    return (
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-expanded={isOpen}
        title={label}
        className={cn(
          'panel-chevron',
          'inline-flex items-center justify-center',
          'h-5 w-6 mr-1.5',
          'rounded text-muted-foreground',
          'hover:bg-border/40 hover:text-foreground',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary/60',
          'transition-colors duration-120',
          className,
        )}
        {...rest}
      >
        {isOpen ? <PanelOpenIcon /> : <PanelClosedIcon />}
      </button>
    )
  },
)

const ICON_PROPS = {
  className: 'h-4 w-4',
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.25,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

function PanelClosedIcon() {
  return (
    <svg data-icon="panel-closed" {...ICON_PROPS}>
      <rect x="2" y="2" width="12" height="12" rx="1.5" />
      <path d="M2 10 H14" />
      <path d="M6.5 12.75 L8 11.25 L9.5 12.75" />
    </svg>
  )
}

function PanelOpenIcon() {
  return (
    <svg data-icon="panel-open" {...ICON_PROPS}>
      <rect x="2" y="2" width="12" height="12" rx="1.5" />
      <path d="M2 10 H14 V12.5 A1.5 1.5 0 0 1 12.5 14 H3.5 A1.5 1.5 0 0 1 2 12.5 Z" fill="currentColor" />
    </svg>
  )
}
