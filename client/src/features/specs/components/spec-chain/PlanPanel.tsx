// The plan of a conversation: the chain it is putting together or building, and under it
// the Spec of the step the person is looking at. An Intent is corrected, accepted and saved
// there, one step at a time; once every step is saved the chain is launched from its card.
//
// Saving an Intent, by hand or by Auto Check, never swaps the Spec in view for the next one:
// two Intents look alike, and a new one full of marks would read as the save having failed.
// The saved Spec stays, with what Auto Check settled, and the next Intent is one click away.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import type { SpecChain } from '../../lib/spec-record'
import { SpecPanel } from '../spec-panel/SpecPanel'
import { ChainCard } from './ChainCard'

/** The Intent last in view in each plan: Auto Check goes on with the panel closed, and opening it again shows how that one ended. */
const lastIntent = new Map<string, number>()

export function PlanPanel({ projectId, chain, conversationId, className }: { projectId: string; chain: SpecChain; conversationId: string; className?: string }) {
  const { t } = useTranslation('specPanel')
  const plan = `${projectId}:${chain.id}`
  const [chosen, setChosen] = useState<number | null>(null)
  const has = (id: number | null | undefined): id is number => id !== null && id !== undefined && chain.members.some((member) => member.id === id)
  const kept = chain.state === 'draft' ? chain.members.find((member) => member.id === lastIntent.get(plan) && (member.state === 'intent' || member.state === 'saved'))?.id : undefined
  const walked = chain.autoCheck?.state === 'running' ? chain.autoCheck.current : undefined
  // Until the person picks one: the Intent Auto Check is on while it goes through the plan, the one they were on, the first step that still needs them, else the one being built.
  const first = (has(walked) ? walked : undefined) ?? kept ?? chain.members.find((member) => member.state === 'intent')?.id ?? chain.current ?? chain.members[0]?.id ?? null
  const shown = has(chosen) ? chosen : first
  const index = chain.members.findIndex((member) => member.id === shown)
  const state = chain.members[index]?.state
  useEffect(() => { if (shown !== null && state === 'intent') lastIntent.set(plan, shown) }, [plan, shown, state])
  // The next one in the order of the plan, then any left before it.
  const next = state === 'saved' && walked === undefined ? [...chain.members.slice(index + 1), ...chain.members.slice(0, index)].find((member) => member.state === 'intent') : undefined
  return (
    <div className={className} data-testid="spec-plan-panel" data-chain-id={chain.id}>
      <ChainCard projectId={projectId} chain={chain} conversationId={conversationId} onOpenSpec={setChosen} selectedSpecId={shown} className="-mx-3" />
      {next && (
        <div className="mt-3 flex min-w-0 justify-end">
          <Button type="button" variant="outline" size="sm" className="min-w-0 max-w-full" data-testid="plan-next-intent" onClick={() => setChosen(next.id)}>
            <span className="truncate">{t('chain.nextIntent', { id: next.id, title: next.title || t('untitled') })}</span><ArrowRight className="ml-1.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          </Button>
        </div>
      )}
      {shown !== null && <SpecPanel key={shown} projectId={projectId} specId={shown} conversationId={conversationId} className="mt-4 px-0.5" />}
    </div>
  )
}
