import { BuilderHalo } from '../../builder/components/project-builder/BuilderHalo'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import * as Dialog from '@radix-ui/react-dialog'
import { UsageProviderIcon } from './UsageProviderIcon'
import { SubscriptionUsageSection } from './SubscriptionUsageSection'
import { useSubscriptionUsage } from '../lib/useSubscriptionUsage'
import { useProviderQuotas } from '../../provider-quota/lib/useProviderQuota'
import { providerName, usageMeters, type UsageMeter } from '../lib/usage-meter'

/** Ring geometry: a 20 px circle with a 2 px stroke, the provider's mark inside. */
const RING_RADIUS = 8.5
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

/**
 * One provider's meter in the status bar: its mark inside a ring that fills with the
 * usage, in a cell the size of a title-bar icon. Quiet grey while fine, amber, red,
 * and a full red ring when the provider refuses work; the figures live in the popover.
 */
function UsageMeterReading({ meter }: { meter: UsageMeter }) {
  const rejected = meter.level === 'rejected'
  const percent = rejected ? 100 : Math.max(0, Math.min(100, meter.percent ?? 0))
  const tone = rejected || meter.level === 'critical' ? 'text-destructive' : meter.level === 'warning' ? 'text-accent-warning' : 'text-muted-foreground group-hover:text-foreground'
  return <span
    data-testid={rejected ? 'usage-limit-reached' : 'usage-meter-reading'}
    data-provider={meter.providerId}
    data-level={meter.level}
    className={`relative grid h-6 w-7 place-items-center transition-colors ${tone}`}
  >
    <svg aria-hidden="true" data-testid="usage-meter" data-percent={Math.round(percent)} viewBox="0 0 20 20" className="h-5 w-5 -rotate-90">
      <circle cx="10" cy="10" r={RING_RADIUS} fill="none" strokeWidth="2" className="stroke-border" />
      {percent > 0 && <circle cx="10" cy="10" r={RING_RADIUS} fill="none" strokeWidth="2" stroke="currentColor" strokeLinecap="round"
        strokeDasharray={`${(percent / 100) * RING_LENGTH} ${RING_LENGTH}`} />}
    </svg>
    <UsageProviderIcon provider={meter.providerId} className="absolute h-2.5 w-2.5" />
  </span>
}

/**
 * Status-bar usage: one meter per provider with a reading, in the snapshot's
 * provider order (nothing at all without a reading), so a provider never
 * disappears because another is busier. Hover, focus or click opens every
 * provider's windows;
 * `details` (today's spend) renders at the end of that popover.
 */
export function SubscriptionUsageFooter({ details }: { details?: ReactNode } = {}) {
  const { t } = useTranslation('subscriptionUsage')
  const { snapshot, busy, refresh } = useSubscriptionUsage()
  const quotas = useProviderQuotas()
  const meters = usageMeters(snapshot, quotas)
  const refreshing = busy || !!snapshot?.providers.some(provider => provider.refreshState === 'refreshing')
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ right: 16, bottom: 32 })
  const trigger = useRef<HTMLButtonElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const opened = useRef(false)
  const cancelClose = () => { clearTimeout(closeTimer.current) }
  useEffect(() => () => clearTimeout(closeTimer.current), [])
  const changeOpen = (value: boolean) => {
    cancelClose()
    if (value && !opened.current) {
      const bounds = trigger.current?.getBoundingClientRect()
      if (bounds) setPosition({ right: Math.max(12, window.innerWidth - bounds.right), bottom: window.innerHeight - bounds.top + 6 })
      void refresh()
    }
    opened.current = value
    setOpen(value)
  }
  const scheduleClose = () => {
    cancelClose()
    closeTimer.current = setTimeout(() => {
      if (document.activeElement === trigger.current || document.activeElement?.closest('[data-usage-menu]')) return
      changeOpen(false)
    }, 180)
  }
  if (meters.length === 0) return null
  const label = meters.map((meter) => meter.level === 'rejected'
    ? t('statusBar.rejectedLabel', { provider: providerName(meter.providerId) })
    : t('statusBar.label', { provider: providerName(meter.providerId), percent: Math.round(meter.percent ?? 0) })).join(' ')
  return <Dialog.Root open={open} onOpenChange={changeOpen} modal={false}>
    <Dialog.Trigger asChild>
      <button ref={trigger} type="button" aria-label={label} data-testid="usage-trigger" className="group flex h-6 items-center gap-1 rounded hover:bg-muted/50 focus-visible:outline focus-visible:outline-ring" onPointerEnter={event => { if (event.pointerType === 'mouse') changeOpen(true) }} onPointerLeave={scheduleClose} onFocus={() => changeOpen(true)} onBlur={scheduleClose} onClick={event => { event.preventDefault(); changeOpen(true) }}>
        {meters.map((meter) => <UsageMeterReading key={meter.providerId} meter={meter} />)}
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Content aria-busy={refreshing} data-usage-menu className="font-sans fixed z-50 w-[min(320px,calc(100vw-24px))] max-h-[calc(100dvh-48px)] rounded-xl border border-border bg-card p-2 shadow-xl outline-none" style={position} onPointerEnter={cancelClose} onPointerLeave={scheduleClose} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null) && event.relatedTarget !== trigger.current) scheduleClose() }} onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}>
        <Dialog.Title className="sr-only">{t('title')}</Dialog.Title>
        <Dialog.Description className="sr-only">{t('subtitle')}</Dialog.Description>
        <BuilderHalo active={refreshing} radius="0.75rem" inset={0} fadeInMs={450} fadeOutMs={800} />
        <div className="max-h-[calc(100dvh-64px)] overflow-y-auto"><SubscriptionUsageSection expanded menu />{details}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
