// The plan of a conversation: while any of its steps is an Intent, the card the person agrees to, one gesture for all of
// them; afterwards the chain, and under it the Spec of the step they are looking at.

import { useRef, useState } from 'react'
import { useStandingsOf } from '../../hooks/useStandingsOf'
import type { SpecChain } from '../../lib/spec-record'
import { useBeginning } from '../intent-card/use-go-to'
import { useOnePress } from '../intent-card/use-one-press'
import { SpecPanel } from '../spec-panel/SpecPanel'
import { ChainCard } from './ChainCard'
import { PlanCard } from './PlanCard'

export function PlanPanel({ projectId, chain, conversationId, className }: { projectId: string; chain: SpecChain; conversationId: string; className?: string }) {
  const [chosen, setChosen] = useState<number | null>(null)
  const picked = chain.members.find((member) => member.id === chosen)
  const isPlan = chain.state === 'draft' && chain.members.some((member) => member.state === 'intent')
  // They are built one after another: with nothing built of the first one, nothing is of any.
  const next = chain.members.find((member) => member.id === chain.current), known = useStandingsOf(projectId, next ? [next.id] : [])
  const undoable = !isPlan && chain.done === 0 && !!next && known.get(next.id)?.undoable === true
  // Of a chain, the one being built until they pick another; finished, all of it is what they look at. A plan shows its Intents itself: apart, only one that is saved and they pick.
  const shown = isPlan ? (picked && picked.state !== 'intent' ? picked.id : null) : picked?.id ?? (chain.standing === 'done' ? null : chain.current ?? chain.members[0]?.id ?? null)
  const panel = useRef<HTMLDivElement>(null)
  useBeginning(panel, isPlan ? 'plan' : 'chain')
  useOnePress(panel)
  return (
    <div ref={panel} className={className} data-testid="spec-plan-panel" data-chain-id={chain.id}>
      {isPlan ? <PlanCard projectId={projectId} chain={chain} onOpenSpec={setChosen} /> : <ChainCard projectId={projectId} chain={chain} conversationId={conversationId} onOpenSpec={setChosen} selectedSpecId={shown} undoable={undoable} className="-mx-3" />}
      {shown !== null && <SpecPanel key={shown} projectId={projectId} specId={shown} conversationId={conversationId} undo={!undoable} leads={false} className="mt-4 px-0.5" />}
    </div>
  )
}
