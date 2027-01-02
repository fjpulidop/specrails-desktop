// What a night left for the person, without beginning or halfway: now, or the next night. The same buttons in its row and in the panel of the Spec.

import { useState } from 'react'
import { Button } from '../../../components/ui/button'
import { useSchedule } from '../hooks/useSchedule'
import type { Acts } from '../lib/acts'
import { againOf } from '../lib/plan'
import type { Words } from '../lib/said'
import type { GroupView, ItemView } from '../lib/view'
import { headingOf } from '../lib/when'

/** «Esta noche, 23:30»: with what there is for tonight or, without anything, at the hour of its own list. Its name is that of the hour it goes to. */
export function AgainButton({ items, group, words, acts }: { items: ItemView[]; group: GroupView; words: Words; acts: Acts }) {
  const { view } = useSchedule()
  return <Button type="button" size="sm" variant="secondary" onClick={() => acts.tonight(items, group)}>{headingOf(words.clock, againOf(view, group, words.clock.now).startsAt)}</Button>
}

/** What it waits for the person to do goes first: raise a limit, sign in (and then, for whoever comes back, to go on), go on without the checks. */
export function WaitsActs({ item, group, words, acts }: { item: ItemView; group: GroupView; words: Words; acts: Acts }) {
  const { s } = words, { reason } = item, lack = reason?.lack, isOver = group.moment === 'over', [isBack, setBack] = useState(false)
  const [label, go] = item.state === 'missed' ? [s('act.launchNow'), () => acts.launchNow([item], group)]
    : reason?.code === 'limit' ? [s('act.raise'), () => acts.raise(group)]
    : lack?.code === 'plan' ? [s('act.limits'), () => acts.raise(group)]
    : lack?.code === 'signin' && lack.command && !isBack && !acts.isThere ? [s('act.signin'), () => { acts.signIn(item.project.id, lack.detail, lack.command!); setBack(true) }]
    : [s(reason?.code === 'checks' ? 'act.goOn' : 'act.goOnNow'), () => acts.goOnNow(item)]
  return <>
    <Button type="button" size="sm" variant="outline" onClick={go}>{label}</Button>
    {/* While its list still works, the next one of its chain has this same night. */}
    {isOver && <AgainButton items={[item]} group={group} words={words} acts={acts} />}
  </>
}
