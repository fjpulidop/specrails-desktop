import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Laptop } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { cn } from '../../../lib/utils'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi, CloudError } from '../lib/cloud-api'
import { useHasLeft, useLastSeen } from '../hooks/useLastSeen'
import { wholeChainWords } from '../lib/cloud-words'
import type { Buildable, BuildView, ComesWithMission } from '../lib/types'

/** How "Continue here" looks at the end of the line that says where something is: words that can be pressed, and no frame. */
export const GO_ON = 'shrink-0 px-1.5 text-caption text-foreground'

/**
 * "Being built on X", at a glance: a card, the head of a Spec, a chain. `narrow`: the classes that leave only the icon where the
 * words do not fit. `step`: with how far it is in its plan ("3/7"), where nothing else says it. `short`: only where ("On X"),
 * beside what already says that it is being built. `atRest`: it is there, stopped or delivered, and nothing goes on.
 */
export function BuiltElsewhereMark({ build, step = false, short = false, atRest = false, narrow, className }: { build: BuildView | null; step?: boolean; short?: boolean; atRest?: boolean; narrow?: string; className?: string }) {
  const { t } = useTranslation('cloudProfiles')
  const { t: ts } = useTranslation('specPanel')
  const seen = useLastSeen(build), left = useHasLeft()(build?.computer.id ?? '')
  if (!build) return null
  const label = t(left ? 'elsewhere.markLeft' : atRest ? 'elsewhere.on' : 'elsewhere.mark', { computer: build.computer.name })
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
 * In place of what starts, edits or delivers a Spec or a chain that another computer builds, in one line:
 * why it is not here, and the way to go on with it on this computer. What is asked for is what the question
 * says: when the Spec turns out to come with its chain, nothing is taken and it asks again, for the whole chain.
 * Of a computer that is not in the account any more it says so: there is nowhere to go, nobody who stops, and what it did not
 * upload does not come.
 */
export function BuiltElsewhereNote({ build, atRest, onTaken, className }: { build: BuildView; atRest?: 'stopped' | 'delivered'; onTaken?: () => void; className?: string }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const [asking, setAsking] = useState(false)
  const { item, computer } = build
  /** What the question is about. The build may change under it, and the person said yes to what they read. `comes`, `from`: what a refusal said that comes, and from which computer. */
  const [asked, setAsked] = useState<{ item: Buildable; comes?: ComesWithMission; from?: string }>({ item })
  const left = useHasLeft()(computer.id)
  const kindOf = (one: Buildable) => `${'spec' in one ? 'Spec' : 'Chain'}${left ? 'Left' : ''}` as const
  // It is why somebody would go on here.
  const seen = useLastSeen(build)
  const take = async (): Promise<void> => {
    const taken = await run('takeover', async () => {
      try { await cloudApi.takeOver(build.projectId, asked.item) } catch (error) {
        const more = error instanceof CloudError ? error.comes?.[0] : undefined
        if (!more?.chain) throw error
        setAsked({ item: { chain: more.chain.id }, comes: more, from: (error as CloudError).details[0] })
        return 'asked'
      }
      return 'done'
    })
    if (taken === 'asked') return
    setAsking(false)
    if (taken) onTaken?.()
  }
  return (
    <div className={cn('flex min-w-0 items-center gap-1 text-caption text-muted-foreground', className)} data-testid="built-elsewhere-note">
      <Laptop className="mr-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <p className="min-w-0">
        {t(atRest && !left && 'spec' in item ? `elsewhere.noteSpec${atRest === 'stopped' ? 'Stopped' : 'Delivered'}` as const : `elsewhere.note${kindOf(item)}`, { computer: computer.name, chain: 'chain' in item ? item.chain : '' })}
        {seen && ` ${t('elsewhere.lastSeen', { when: seen })}`}
      </p>
      <Button type="button" variant="ghost" size="sm" className={GO_ON} onClick={() => { setAsked({ item }); setAsking(true) }} data-testid="take-over">{t('elsewhere.takeOver')}</Button>
      <ConfirmDialog open={asking} onOpenChange={setAsking} busy={busy !== null} title={t('elsewhere.confirmTitle')} description={t(`elsewhere.confirm${kindOf(asked.item)}`, { computer: asked.from || computer.name })}
        confirmLabel={t('elsewhere.confirm')} onConfirm={take} testId="take-over-dialog" confirmTestId="take-over-confirm">
        {asked.comes && <p role="alert" className="text-foreground" data-testid="take-over-whole">{wholeChainWords(t, asked.comes)}</p>}
      </ConfirmDialog>
    </div>
  )
}
