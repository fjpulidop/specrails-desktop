// In a dialog that launches, for what begins now on this computer: the first thing that is missing, and its button. It says it and no more: whoever launches it is there, and decides.

import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '../../../components/ui/button'
import { openProjectSettings } from '../../../lib/app-settings-events'
import { useSignIn } from '../../cloud-profiles/hooks/useSignIn'
import { useWords } from '../hooks/useSchedule'
import { SETTINGS } from '../lib/acts'
import { firstLack, lackWords } from '../lib/said'
import { scheduleApi } from '../lib/schedule-api'
import type { Lack, Scheduled } from '../lib/view'

/** `agent`: who builds it, when the dialog lets the person choose. `onLeave`: it is put right in another place, and the dialog gives way to it. */
export function LaunchCheck({ projectId, target, agent, onLeave }: { projectId: string; target: Scheduled; agent?: string; onLeave: () => void }) {
  const words = useWords(), { s } = words, { signIn } = useSignIn()
  const [lack, setLack] = useState<Lack>(), [isLooking, setLooking] = useState(true), [isBack, setBack] = useState(false), [turn, setTurn] = useState(0)
  const asked = JSON.stringify([{ projectId, what: target }, agent])
  useEffect(() => {
    let live = true
    setLooking(true)
    // While it is looked at nothing is said, and one that could not be looked at says nothing either.
    void scheduleApi.missing(...JSON.parse(asked) as Parameters<typeof scheduleApi.missing>).then(firstLack).catch(() => undefined).then((found) => { if (live) { setLack(found); setLooking(false); setBack(false) } })
    return () => { live = false }
  }, [asked, turn])
  if (!lack) return null
  const settings = SETTINGS[lack.code as keyof typeof SETTINGS], isSignIn = lack.code === 'cloud' && !isBack
  const press = (): void => {
    if (isLooking) return
    if (settings) { onLeave(); openProjectSettings(...settings, projectId) } else if (isSignIn) { signIn(); setBack(true) } else setTurn(turn + 1)
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/50 py-2.5" data-testid="launch-check">
      <p role="status" className="min-w-[12rem] flex-1 text-body text-foreground">{lack.code === 'fetch' ? s('note.fetch_now', { repository: lack.repository ?? lack.detail }) : lackWords(lack, false, words)}</p>
      <Button type="button" size="sm" variant="secondary" data-fix={lack.code} aria-busy={isLooking || undefined} onClick={press}>
        {isLooking && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{s(settings ? 'act.project' : isSignIn ? 'act.signin' : 'act.recheck')}
      </Button>
    </div>
  )
}
