// The quiet line under a title: project, criteria, time, spend, and what became of its delivery. Each fact is one piece that never breaks inside.

import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../../../lib/utils'
import { amountOf } from '../lib/money'
import type { Words } from '../lib/said'
import { leftOf, type DeliveryNote, type ItemView, type SpecView } from '../lib/view'
import { lasted, phrase } from '../lib/when'

const Fact = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn('num shrink-0', className)}>{children}</span>
/** What became of a delivery begins a line of its own in a narrow page. */
const OWN_LINE = 'basis-full @3xl/schedule:basis-auto'
/** Only the first is said, in this order: what the person has to look at before merging. */
const NOTES: readonly DeliveryNote[] = ['noPullRequest', 'findings', 'conflict', 'checksFail', 'unreviewed', 'checksRun']
const NOTE_KEY = { noPullRequest: 'fact.noPullRequest', findings: 'fact.findings', conflict: 'fact.conflict', checksFail: 'fact.checksFail', unreviewed: 'fact.unreviewed', checksRun: 'fact.checksRun' } as const

export const money = (usd: number, about: boolean | undefined, { s, language }: Pick<Words, 's' | 'language'>): string => (about ? s('fact.about', { amount: amountOf(usd, language) }) : amountOf(usd, language))
export const criteriaWords = ({ criteria, standing }: Pick<SpecView, 'criteria' | 'standing'>, { s, p }: Pick<Words, 's' | 'p'>): string =>
  standing === 'saved' || standing === 'queued' ? s('fact.criteria', { count: criteria.total }) : p('criteria.progress', criteria)

export function DeliveryFact({ spec, base = 'main', words: { s } }: { spec: SpecView; base?: string; words: Words }) {
  const note = NOTES.find((code) => spec.notes?.includes(code))
  if (note) return <Fact className={cn(OWN_LINE, 'inline-flex min-w-0 shrink items-baseline gap-1.5 text-foreground')}>{note !== 'checksRun' && <TriangleAlert className="h-3.5 w-3.5 shrink-0 self-center text-accent-warning" aria-hidden />}{s(NOTE_KEY[note], { base })}</Fact>
  if (spec.mergeable) return <Fact className={cn(OWN_LINE, 'text-foreground')}>{s('fact.mergeable')}</Fact>
  return spec.branch ? <Fact className={cn(OWN_LINE, 'min-w-0 shrink truncate')}>{s('fact.onBranch', { branch: spec.branch })}</Fact> : null
}

/** `isAhead`: in a wide page its project and its criteria are columns, and are not said again under its title. */
export function ItemFacts({ item, isAhead, byHand, words, className }: { item: ItemView; isAhead?: boolean; byHand?: boolean; words: Words; className?: string }) {
  const { s, p, clock } = words, { chain } = item, spec = item.specs[0]!
  const inColumns = isAhead && '@3xl/schedule:hidden', spent = chain ? chain.spentUsd : spec.spentUsd, about = chain ? chain.about : spec.about, waits = item.state !== 'launched'
  return (
    <p className={cn('flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5 text-label font-normal text-muted-foreground', className)}>
      <Fact className={cn('max-w-full truncate @3xl/schedule:min-w-[5.75rem]', inColumns)}>{item.project.name}</Fact>
      {item.project.profile && <Fact>{s('fact.profile', { profile: item.project.profile })}</Fact>}
      <Fact className={cn('@3xl/schedule:min-w-[5.5rem]', inColumns)}>{chain ? (waits ? s('fact.inChain', { count: leftOf(item) }) : p('chain.progress', { done: chain.done, total: item.specs.length })) : criteriaWords(spec, words)}</Fact>
      {!waits && !chain && spec.standing !== 'delivered' && spec.standing !== 'merged' && spec.standing !== 'stopped' && spec.workedMs > 0 && <Fact className="@3xl/schedule:min-w-[4rem]">{lasted(clock, spec.workedMs)}</Fact>}
      {!waits && spent !== null && <Fact className="@3xl/schedule:min-w-[4rem]">{money(spent, about, words)}</Fact>}
      {byHand && spec.launchedAt && <Fact>{s('fact.byHand', { at: phrase(clock, 'at', Date.parse(spec.launchedAt)) })}</Fact>}
      {!chain && <DeliveryFact spec={spec} words={words} />}
      {chain?.pullRequest && chain.standing !== 'working' && (chain.mergeable ? <Fact className={cn(OWN_LINE, 'text-foreground')}>{s('fact.mergeable')}</Fact> : <Fact className={cn(OWN_LINE, 'shrink')}>{s('fact.chainMerge', { count: item.specs.length })}</Fact>)}
      {spec.edited && waits && <Fact className="shrink">{s('fact.edited')}</Fact>}
    </p>
  )
}
