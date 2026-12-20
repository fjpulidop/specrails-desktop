// The plan of a conversation: the chain it is putting together or building, and under it
// the Spec of the step the person is looking at. An Intent is corrected, accepted and saved
// there, one step at a time; once every step is saved the chain is launched from its card.

import { useState } from 'react'
import type { SpecChain } from '../../lib/spec-record'
import { SpecPanel } from '../spec-panel/SpecPanel'
import { ChainCard } from './ChainCard'

export function PlanPanel({ projectId, chain, conversationId, className }: { projectId: string; chain: SpecChain; conversationId: string; className?: string }) {
  const [chosen, setChosen] = useState<number | null>(null)
  // Until the person picks one: the first step that still needs them, else the one being built.
  const first = chain.members.find((member) => member.state === 'intent')?.id ?? chain.current ?? chain.members[0]?.id ?? null
  const shown = chosen !== null && chain.members.some((member) => member.id === chosen) ? chosen : first
  return (
    <div className={className} data-testid="spec-plan-panel" data-chain-id={chain.id}>
      <ChainCard projectId={projectId} chain={chain} conversationId={conversationId} onOpenSpec={setChosen} selectedSpecId={shown} className="-mx-3" />
      {shown !== null && <SpecPanel key={shown} projectId={projectId} specId={shown} conversationId={conversationId} className="mt-4 px-0.5" />}
    </div>
  )
}
