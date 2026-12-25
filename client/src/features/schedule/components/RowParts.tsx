// The small pieces that every row has: its title, the way to its mission, its pull request.

import { ExternalLink, FileText, Link2, MessageSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { cn } from '../../../lib/utils'
import type { PullRequest } from '../lib/view'

const FOCUS = 'rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const QUIET = `inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap text-label text-muted-foreground transition-colors hover:text-foreground ${FOCUS}`

/** Opens the Spec: what it says, its criteria, everything that happened to it. */
export function RowTitle({ id, title, member, onOpen, className }: { id: number; title: string; member?: boolean; onOpen: () => void; className?: string }) {
  return (
    <button type="button" onClick={onOpen} title={title}
      className={cn('flex max-w-full min-w-0 items-baseline gap-2 text-left text-foreground decoration-border underline-offset-4 hover:underline', member ? 'text-body' : 'text-strong font-normal tracking-normal', FOCUS, className)}>
      <span className="num shrink-0 font-mono text-label font-normal text-muted-foreground">#{id}</span>
      <span className="min-w-0 @3xl/schedule:truncate">{title}</span>
    </button>
  )
}
export const ChainTitle = ({ title }: { title: string }) => (
  <p className="flex min-w-0 items-center gap-2 text-strong text-foreground"><Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 @3xl/schedule:truncate" title={title}>{title}</span></p>
)
/** The way back to where it was asked for, or is being built. One that has no mission yet opens its Spec. */
export function OpenMission({ mission, name, onMission, onSpec, className }: { mission: string | null; name: string; onMission: (id: string) => void; onSpec: () => void; className?: string }) {
  const { t } = useTranslation('inbox'), Icon = mission ? MessageSquare : FileText, label = t(mission ? 'actions.openMission' : 'actions.openSpec')
  return <button type="button" onClick={() => (mission ? onMission(mission) : onSpec())} aria-label={`${label}: ${name}`} className={cn(QUIET, className)}><Icon className="h-3 w-3" aria-hidden />{label}</button>
}
export function PullRequestLink({ pull, className }: { pull: PullRequest; className?: string }) {
  const { t } = useTranslation('specPanel')
  return <a href={pull.url} target="_blank" rel="noreferrer" className={cn(QUIET, 'text-foreground', className)}><ExternalLink className="h-3 w-3" aria-hidden />{t('delivery.pullRequestN', { number: pull.number })}</a>
}
/** The sentence of why, and what the person can do about it: beside it, or under it in a narrow page. Without a sentence, when the head of the list has said it. */
export function Why({ text, acts, member, className }: { text?: string; acts?: ReactNode; member?: boolean; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2', member ? 'mb-1' : 'mt-1', className)}>
      {text && <p className="min-w-0 basis-full text-body text-foreground @3xl/schedule:basis-auto">{text}</p>}
      {acts && <div className="flex flex-wrap items-center gap-2">{acts}</div>}
    </div>
  )
}
