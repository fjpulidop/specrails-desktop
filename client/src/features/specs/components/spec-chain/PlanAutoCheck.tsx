import { useTranslation } from 'react-i18next'
import { Loader2, WandSparkles } from 'lucide-react'
import type { SpecChain } from '../../lib/spec-record'

/** How Auto Check goes through a plan, or how it ended, with what it left for the person. */
export function PlanAutoCheck({ chain, className }: { chain: SpecChain; className?: string }) {
  const { t } = useTranslation('specPanel')
  const walk = chain.autoCheck
  if (!walk || chain.state !== 'draft') return null
  const left = chain.members.filter((member) => member.state === 'intent')
  const walked = walk.state === 'running' ? chain.members.find((member) => member.id === walk.current)?.autoCheck : undefined
  return (
    <p role="status" className={`flex min-w-0 items-baseline gap-1.5 text-body text-foreground ${className ?? ''}`} data-testid="chain-auto-check-status" data-state={walk.state}>
      {walk.state === 'running' ? <Loader2 className="h-3 w-3 shrink-0 animate-spin self-center text-muted-foreground" aria-hidden /> : <WandSparkles className="h-3 w-3 shrink-0 self-center text-muted-foreground" aria-hidden />}
      <span className="min-w-0 break-words">
        {walk.state === 'running'
          ? [t('chain.autoCheck.running', { position: Math.min(walk.done + 1, walk.total), total: walk.total }), walk.current !== undefined ? `#${walk.current}` : '', walked?.state === 'running' ? t('chain.autoCheck.pass', { pass: Math.max(1, walked.pass), max: walked.maxPasses }) : ''].filter(Boolean).join(' · ')
          : `${t(`chain.autoCheck.end.${walk.state}`)}${left.length ? ` ${t('chain.autoCheck.left', { count: left.length, specs: left.map((member) => `#${member.id}`).join(', ') })}` : ''}`}
      </span>
    </p>
  )
}
