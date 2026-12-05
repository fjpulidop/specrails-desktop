import * as React from 'react'
import { cn } from '../../lib/utils'

export type RailMarkState = 'idle' | 'travel' | 'arrive'

export interface RailMarkProps extends Omit<React.SVGAttributes<SVGSVGElement>, 'children'> {
  /** Rendered width in px (the mark is 3.2:1; height follows). */
  size?: number
  /** idle: the arrow rests in the pill; travel: the arrow loops through the pill; arrive: one decelerating run into its rest. */
  state?: RailMarkState
  /** Purely decorative marks are hidden from assistive tech. */
  decorative?: boolean
  label?: string
}

/** At or below this width the mark switches to a heavier geometry so the arrow cut stays legible. */
const SMALL_SIZE = 28

/**
 * The Specrails mark: the spec pill with an arrow cut through it in negative
 * space. The same image as the app icon and the boot splash; in motion the
 * arrow travels through the pill and settles back at its rest. Theme-driven gradient.
 */
export function RailMark({
  size = 48,
  state = 'idle',
  decorative = true,
  label = 'Specrails',
  className,
  style,
  ...rest
}: RailMarkProps) {
  const id = React.useId().replace(/:/g, '')
  const gradId = `railmark-grad-${id}`
  const maskId = `railmark-cut-${id}`
  const small = size <= SMALL_SIZE
  const pill = small
    ? { y: 201, height: 112, rx: 56 }
    : { y: 217, height: 80, rx: 40 }
  const cutWidth = small ? 44 : 28
  const motionClass =
    state === 'travel' ? 'animate-mark-travel' : state === 'arrive' ? 'animate-mark-arrive' : ''

  return (
    <svg
      viewBox="64 197 384 120"
      width={size}
      height={Math.round((size * 120) / 384)}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : label}
      data-testid="rail-mark"
      data-state={state}
      data-geometry={small ? 'small' : 'regular'}
      className={cn('shrink-0', className)}
      style={style}
      {...rest}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--color-rail-start, var(--color-accent-primary))" />
          <stop offset="100%" stopColor="var(--color-rail-end, var(--color-accent-secondary))" />
        </linearGradient>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="64" y="197" width="384" height="120">
          <rect x="80" y={pill.y} width="352" height={pill.height} rx={pill.rx} fill="#fff" />
          <polyline
            className={motionClass}
            data-testid="rail-mark-arrow"
            points="222,177 302,257 222,337"
            fill="none"
            stroke="#000"
            strokeWidth={cutWidth}
          />
        </mask>
      </defs>
      <rect
        data-testid="rail-mark-pill"
        x="80"
        y={pill.y}
        width="352"
        height={pill.height}
        rx={pill.rx}
        fill={`url(#${gradId})`}
        mask={`url(#${maskId})`}
      />
    </svg>
  )
}
