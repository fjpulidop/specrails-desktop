// The button of what is missing. What is put right somewhere else (the terminal, the settings, Cloud) leaves "Check again" in its place, for whoever comes back.

import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../components/ui/button'
import { FIX, type Acts } from '../lib/acts'
import type { Words } from '../lib/said'
import type { GroupView, ItemView, Lack } from '../lib/view'

const ELSEWHERE: ReadonlySet<Lack['code']> = new Set(['signin', 'cloud', 'repository', 'no_repository', 'base_branch'])

export function FixButton({ item, lack, group, words: { s }, acts }: { item: ItemView; lack: Lack; group: GroupView; words: Words; acts: Acts }) {
  const [isBack, setBack] = useState(false), [isLooking, setLooking] = useState(false), own = FIX[lack.code as keyof typeof FIX]
  const isLook = isBack || (acts.isThere && lack.code !== 'question') || own === 'act.recheck' || (lack.code === 'signin' && !lack.command)
  const press = (): void => {
    if (isLooking) return
    if (!isLook) { acts.fix(item, lack, group); setBack(ELSEWHERE.has(lack.code)); return }
    setLooking(true)
    void acts.look([item]).finally(() => { setLooking(false); setBack(false) })
  }
  return (
    <Button type="button" size="sm" variant="secondary" data-fix={lack.code} aria-busy={isLooking || undefined} title={lack.code === 'signin' && !isLook ? s('act.signinHint') : undefined} onClick={press}>
      {isLooking && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{s(isLook ? 'act.recheck' : own)}
    </Button>
  )
}
