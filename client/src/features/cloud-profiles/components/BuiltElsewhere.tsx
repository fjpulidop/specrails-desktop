import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Laptop } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { cn } from '../../../lib/utils'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { useHasLeft, useLastSeen } from '../hooks/useLastSeen'
import type { BuildView } from '../lib/types'

/**
 * "Being built on X", at a glance: a card, the head of a Spec, a chain. `narrow`: the classes that leave only the icon where the
 * words do not fit. `step`: with how far it is in its plan ("3/7"), where nothing else says it. `short`: only where ("On X"),
 * beside what already says that it is being built.
 */
export function BuiltElsewhereMark({ build, step = false, short = false, narrow, className }: { build: BuildView | null; step?: boolean; short?: boolean; narrow?: string; className?: string }) {
  const { t } = useTranslation('cloudProfiles')
  const { t: ts } = useTranslation('specPanel')
  const seen = useLastSeen(build), left = useHasLeft()(build?.computer.id ?? '')
  if (!build) return null
  const label = t(left ? 'elsewhere.markLeft' : 'elsewhere.mark', { computer: build.computer.name })
  // One that has not been seen for a while may not be there any more.
  const at = seen === null ? build.progress?.step : undefined
  const whole = [label, seen ? t('elsewhere.seen', { when: seen }) : at ? ts('rails.step', { ...at }) : ''].filter(Boolean).join(' · ')
  return (
    <span title={whole} data-testid="built-elsewhere" className={cn('inline-flex min-w-0 max-w-[14rem] items-center gap-1 text-caption text-muted-foreground', className)}>
      <Laptop className="h-3 w-3 shrink-0" aria-hidden />
      <span className={cn('truncate', narrow)} aria-hidden={narrow ? true : undefined}>{short ? t('elsewhere.on', { computer: build.computer.name }) : label}</span>
      {step && at && <span className={cn('num shrink-0', narrow)} aria-hidden={narrow ? true : undefined}>· {at.number}/{at.of}</span>}
      {narrow && <span className="sr-only">{whole}</span>}
    </span>
  )
}

/**
 * In place of what starts, edits or delivers a Spec or a chain that another computer builds:
 * why it is not here, and the way to go on with it on this computer. Of a computer that is not in the account any more it says so:
 * there is nowhere to go, nobody who stops, and what it did not upload does not come.
 */
export function BuiltElsewhereNote({ build, onTaken, className }: { build: BuildView; onTaken?: () => void; className?: string }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const [asking, setAsking] = useState(false)
  const { item, computer } = build
  const left = useHasLeft()(computer.id), kind = `${'spec' in item ? 'Spec' : 'Chain'}${left ? 'Left' : ''}` as const
  // It is why somebody would go on here.
  const seen = useLastSeen(build)
  const take = async (): Promise<void> => {
    const taken = await run('takeover', () => cloudApi.takeOver(build.projectId, item))
    setAsking(false)
    if (taken) onTaken?.()
  }
  return (
    <div className={cn('flex flex-wrap items-center justify-end gap-2', className)} data-testid="built-elsewhere-note">
      <p className="mr-auto min-w-[12rem] flex-1 text-body text-muted-foreground">
        {t(`elsewhere.note${kind}`, { computer: computer.name, chain: 'chain' in item ? item.chain : '' })}
        {seen && ` ${t('elsewhere.lastSeen', { when: seen })}`}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => setAsking(true)} data-testid="take-over">{t('elsewhere.takeOver')}</Button>
      <ConfirmDialog open={asking} onOpenChange={setAsking} busy={busy !== null} title={t('elsewhere.confirmTitle')} description={t(`elsewhere.confirm${kind}`, { computer: computer.name })}
        confirmLabel={t('elsewhere.confirm')} onConfirm={take} testId="take-over-dialog" confirmTestId="take-over-confirm" />
    </div>
  )
}
