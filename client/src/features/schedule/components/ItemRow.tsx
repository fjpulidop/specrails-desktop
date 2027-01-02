// One row of a list: a Spec, or a chain with its Specs under it. What it says comes from lib/said; what it can do, from the page.

import { GripVertical } from 'lucide-react'
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core'
import type { CSSProperties, ReactNode, Ref } from 'react'
import { Button } from '../../../components/ui/button'
import { OverflowActions, type OverflowActionItem } from '../../../components/ui/overflow-actions'
import { cn } from '../../../lib/utils'
import { stopWords } from '../../specs/components/spec-panel/spec-words'
import type { Acts } from '../lib/acts'
import { CELL, ROW } from '../lib/row-grid'
import { firstLack, itemSaid, lackWords, missedWords, specSaid, startsWords, type Words } from '../lib/said'
import { isAtWork, isSaidAbove, leftOf, needsPerson, type GroupView, type ItemView, type SpecView } from '../lib/view'
import { isTonight } from '../lib/when'
import { sentences } from '../lib/words'
import { useSchedule } from '../hooks/useSchedule'
import { useSpecHour, type SpecHour } from '../hooks/useSpecHour'
import { DeliveryFact, ItemFacts, criteriaWords } from './Facts'
import { FixButton } from './FixButton'
import { ChainTitle, OpenMission, PullRequestLink, RowTitle, Why } from './RowParts'
import { StateMark } from './StateMark'
import { StepTrack } from './StepTrack'
import { WaitsActs } from './WaitsActs'

export interface RowDrag { ref: Ref<HTMLLIElement>; style: CSSProperties; attributes: DraggableAttributes; listeners: DraggableSyntheticListeners; isDragging: boolean }
interface ItemRowProps {
  item: ItemView
  /** Null: launched by hand, it is of no group. */
  group: GroupView | null
  words: Words
  acts: Acts
  /** The only one that a night left has its buttons in its row; of several, the head of the list has them. */
  isOnlyOne?: boolean
  isHourSaid?: boolean
  place?: { index: number; total: number }
  drag?: RowDrag
}

/** What can be done with one that stopped: the same words and the same order as in the panel of the Spec. */
function StoppedActs({ item, spec, acts, words: { p, inbox } }: { item: ItemView; spec: SpecView; acts: Acts; words: Words }) {
  // What it did is on that computer: its panel says what can be done from here.
  if (acts.isThere) return <Button type="button" size="sm" variant="secondary" onClick={() => acts.openSpec(item, spec)}>{inbox('actions.openSpec')}</Button>
  return <>
    <Button type="button" size="sm" variant="secondary" onClick={() => acts.resume(item, spec)}>{p('tasks.stopped.resume')}</Button>
    <Button type="button" size="sm" variant="outline" onClick={() => acts.relaunch(item, spec)}>{p('tasks.stopped.relaunch')}</Button>
  </>
}

/** Why, and what to do about it, of the row as a whole. Null: there is nothing to say. */
function itemWhy({ item, group, words, acts, isOnlyOne }: ItemRowProps, again: SpecHour | undefined): { text?: string; acts?: ReactNode } | null {
  const { p, clock, language } = words, spec = item.specs[0]!
  if (item.state === 'waiting') {
    const lack = group && firstLack({ lacks: item.lacks.filter((one) => !isSaidAbove(group, one)) })
    if (!lack) return null
    return { text: lackWords(lack, group.moment === 'ahead' && isTonight(clock, Date.parse(group.startsAt)), words, group.endsAt), acts: lack.person ? <FixButton item={item} lack={lack} group={group} words={words} acts={acts} /> : undefined }
  }
  // It has another hour already: that is what is said of it, besides why.
  const next = again ? startsWords(again.group, words) : ''
  if (item.reason && group && item.state !== 'left') {
    // Of a night the computer was not there for, the head has said it for all of them.
    const isMissed = item.state === 'missed', isSaid = isMissed && (group.hold?.code === 'slept' || group.hold?.code === 'closed')
    const text = sentences([!isSaid && missedWords(item.reason, group, words, !isMissed), next], language)
    // Of several that did not begin, the head of the list has the buttons.
    const own = item.waits && (!isMissed || isOnlyOne) ? <WaitsActs item={item} group={group} words={words} acts={acts} /> : undefined
    return text || own ? { text, acts: own } : null
  }
  if (!item.chain && spec.standing === 'stopped' && spec.stop) return { text: sentences([stopWords(p, spec.stop).detail, next], language), acts: <StoppedActs item={item} spec={spec} acts={acts} words={words} /> }
  return next ? { text: next } : null
}

/** The Spec that a row opens: in a chain, the one that stopped, or the one it is at. */
const mainOf = ({ specs }: ItemView): SpecView => specs.find(({ standing }) => standing === 'stopped') ?? specs.find(isAtWork) ?? specs.find(({ standing }) => standing === 'saved') ?? specs[0]!

function rowMenu({ item, group, words, acts, place }: ItemRowProps, again: SpecHour | undefined): OverflowActionItem[] {
  const { s, p, inbox } = words, { state } = item
  const open: OverflowActionItem = { id: 'open', label: inbox('actions.openSpec'), onSelect: () => acts.openSpec(item, mainOf(item)) }
  if (state === 'launched' || state === 'launching' || !group) {
    if (item.waits && group) return [open, { id: 'move', label: s('act.move'), onSelect: () => acts.move([item], group) }]
    return !again && mainOf(item).standing === 'stopped' ? [open, { id: 'again', label: s('board.schedule'), onSelect: () => acts.again(item) }] : [open]
  }
  const isMissed = state === 'missed', now = { id: 'now', label: s('act.launchNow'), onSelect: () => acts.launchNow([item], group), disabled: needsPerson(item) }, move = { id: 'move', label: s('act.move'), onSelect: () => acts.move([item], group) }
  return [
    ...(isMissed ? [open, ...(item.waits ? [now, move] : [])] : [now, move]),
    ...(place && place.total > 1 ? [
      { id: 'up', label: p('chain.moveUp'), onSelect: () => acts.reorder(group, item, -1), disabled: place.index === 0 },
      { id: 'down', label: p('chain.moveDown'), onSelect: () => acts.reorder(group, item, 1), disabled: place.index === place.total - 1 },
    ] : []),
    { id: 'remove', label: !isMissed && isTonight(words.clock, Date.parse(group.startsAt)) ? s('act.remove_tonight') : s('act.remove'), hint: s(item.chain ? 'act.removeChainHint' : 'act.removeHint'), destructive: true, onSelect: () => acts.remove(item) },
  ]
}

function MemberRow({ item, spec, index, isAhead, words, acts }: { item: ItemView; spec: SpecView; index: number; isAhead: boolean; words: Words; acts: Acts }) {
  const { p } = words, why = spec.standing === 'stopped' && spec.stop ? stopWords(p, spec.stop).detail : null, said = specSaid(spec, words)
  // Of a chain that has not begun, its row says how it stands: its Specs only say what they are.
  const hasBegun = item.state === 'launched' || spec.standing !== 'saved'
  return (
    <li className={cn(ROW, 'items-center')} data-spec-id={spec.id} data-standing={spec.standing}>
      <span className={cn(CELL.state, 'empty:hidden')}>{hasBegun && <StateMark said={said} />}</span>
      <div className={cn(CELL.member, isAhead ? CELL.titleAhead : CELL.titleSince, !hasBegun && '@lg/schedule:pr-20 @3xl/schedule:pr-0')}>
        <span className="num w-5 shrink-0 text-label font-normal text-muted-foreground" aria-hidden>{index + 1}</span>
        <RowTitle id={spec.id} title={spec.title} member onOpen={() => acts.openSpec(item, spec)} />
      </div>
      <div className={cn(CELL.apart, 'items-center gap-x-4 pl-5', hasBegun ? '-mt-1' : '@lg/schedule:row-start-1 @lg/schedule:justify-self-end @lg/schedule:pl-0')}>
        {(item.state !== 'launched' || spec.standing !== 'saved') && <span className={cn('num text-label font-normal text-muted-foreground', CELL.figures)}>{criteriaWords(spec, words)}</span>}
        {!isAhead && hasBegun && <OpenMission mission={spec.mission} name={spec.title} onMission={acts.openMission} onSpec={() => acts.openSpec(item, spec)} className={CELL.mission} />}
      </div>
      {spec.step && spec.standing === 'working' && <div className={cn(CELL.below, 'pb-1 pl-5')}><StepTrack step={spec.step} words={words} /></div>}
      {why && <div className={cn(CELL.below, 'pl-5')}><Why member text={why} acts={<StoppedActs item={item} spec={spec} acts={acts} words={words} />} /></div>}
      {spec.notes?.length && spec.standing === 'delivered' ? <div className={cn(CELL.below, 'pb-1 pl-5 text-label font-normal')}><DeliveryFact spec={spec} words={words} /></div> : null}
    </li>
  )
}

export function ItemRow(props: ItemRowProps) {
  const { item, group, words, acts, drag, isHourSaid } = props, { s, p } = words, { chain } = item, spec = item.specs[0]!
  const isAhead = group?.moment === 'ahead', again = useSpecHour(item.project.id, item.what), later = item.state === 'waiting' || item.state === 'launching' ? undefined : again
  const isFull = useSchedule(({ view }) => !!view && view.places.running >= view.places.most), said = itemSaid(item, group, words, isFull), why = itemWhy(props, later), menu = rowMenu(props, later)
  const name = chain ? item.title : `#${spec.id} ${item.title}`, pull = chain ? chain.pullRequest : spec.pullRequest
  const mission = chain ? mainOf(item).mission ?? item.specs.find((one) => one.mission)?.mission ?? null : spec.mission
  return (
    <li ref={drag?.ref} style={drag?.style} data-testid="schedule-item" data-item={item.id} data-state={said.state} tabIndex={-1}
      className={cn('group/row relative scroll-mt-16 border-b border-border/50 py-[calc(var(--density-row-y)-0.125rem)] outline-none focus-visible:rounded-control focus-visible:ring-2 focus-visible:ring-ring', ROW, drag?.isDragging && 'z-10 cursor-grabbing rounded-control bg-popover')}>
      {drag && <button type="button" {...drag.attributes} {...drag.listeners} aria-label={s('act.reorder', { name })} className="absolute -left-4 top-[calc(var(--density-row-y)-0.125rem)] grid h-6 w-4 cursor-grab touch-none place-items-center rounded-[4px] text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/row:opacity-100 active:cursor-grabbing"><GripVertical className="h-3.5 w-3.5" aria-hidden /></button>}
      <span className={CELL.state}><StateMark said={said} /></span>
      <div className={cn(CELL.title, isAhead ? CELL.titleAhead : CELL.titleSince)}>
        {chain ? <ChainTitle title={item.title} /> : <RowTitle id={spec.id} title={item.title} onOpen={() => acts.openSpec(item, spec)} />}
      </div>
      {isAhead && <>
        <span className={cn('hidden min-w-0 max-w-[12rem] truncate text-label font-normal leading-6 text-muted-foreground @3xl/schedule:block', CELL.project)} title={item.project.name}>{item.project.name}</span>
        <span className={cn('num hidden text-label font-normal leading-6 text-muted-foreground @3xl/schedule:block', CELL.figures)}>{chain ? s('fact.inChain', { count: leftOf(item) }) : criteriaWords(spec, words)}</span>
      </>}
      <div className={cn(CELL.apart, isAhead ? 'flex-wrap items-center justify-between gap-x-4' : 'flex-col items-start')}>
        <ItemFacts item={item} isAhead={isAhead} byHand={!group && !isHourSaid} words={words} className={CELL.facts} />
        <div className="flex flex-wrap items-center gap-x-5 @3xl/schedule:contents">
          {pull && <PullRequestLink pull={pull} className={CELL.pull} />}
          <OpenMission mission={mission} name={name} onMission={acts.openMission} onSpec={() => acts.openSpec(item, mainOf(item))} className={CELL.mission} />
        </div>
      </div>
      <div className={cn(CELL.below, 'empty:hidden')}>
        {!chain && spec.step && spec.standing === 'working' && <div className="mt-0.5"><StepTrack step={spec.step} words={words} /></div>}
        {why && <Why {...why} className={cn(chain && 'mb-1.5')} />}
      </div>
      {chain && (
        <ol aria-label={p('chain.label')} className="col-span-2 mt-1 @lg/schedule:contents">
          {item.specs.map((one, index) => <MemberRow key={one.id} item={item} spec={one} index={index} isAhead={isAhead} words={words} acts={acts} />)}
        </ol>
      )}
      <OverflowActions label={s('act.more', { name })} items={menu} testId="schedule-item-more" className={CELL.more} />
    </li>
  )
}
