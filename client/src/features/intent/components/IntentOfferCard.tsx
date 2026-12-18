// ─── Intent-or-Implement offer card (```flow-offer) ─────────────────────────────
// Rendered by missions through the extension fence slot. Intent and Implement
// never compete: two options with equal weight, always in the same order
// (IntentSession, then spec + Implement), and the agent's reason as neutral context
// ("Why the agent asked"). A legacy offer's `recommended` is ignored.
//   Intent      → the entry confirmation (IntentEntryCard) in place; Start begins
//               the Intent and records { chosenMode: 'flow', flowId }.
//   Implement → replies to the agent so it continues with framing + spec draft.
// The decision (chosenMode) persists on agent_messages.intent so the card
// renders frozen after a reload. It is also the timeline anchor of the Intent's
// hand-off decision (`flow-hand-off`).
//
// Focus never falls to the document across the card's transitions: the entry
// card takes it (its heading), Cancel returns it to the Explore option, Start
// sends it to the Intent's strip, and the frozen stub takes it (and is
// announced through the strip's live region) when the decision lands.

import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { motion } from 'motion/react'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { ArrowUpRight, Ban, CheckCircle2, FileText, Hammer, Waves } from 'lucide-react'
import { focusPrCard } from '../../missions/components/agent-run-failure'
import { cn } from '../../../lib/utils'
import type { MissionFenceCardProps } from '../../missions/context/MissionExtensionsContext'
import { patchAgentMessageIntent, type AgentMessageIntent } from '../../missions/lib/agent-api'
import { useAgentChat } from '../../missions/context/AgentChatContext'
import { intentFor, recordLocalIntent, useLocalIntents } from '../../rails/lib/rail-launch-intents'
import { useConversationFlow } from '../context/IntentContext'
import { isOpenFlow, type IntentSession } from '../lib/intent-api'
import { FLOW_OFFER_MODES, parseFlowOffer, type IntentMode } from '../lib/intent-offer'
import { IntentEntryCard, focusFlowBarWhenShown } from './IntentEntryCard'
import { announceFlow } from './IntentDock'
import { useInterfaceLevel } from '../../../context/InterfaceLevelContext'

export function IntentOfferCard({ payload, index, messageId, conversationId, projectId, intents, isStreaming, onSend }: MissionFenceCardProps) {
  const { t } = useTranslation('agent')
  const reduced = useReducedMotion()
  const { active } = useAgentChat()
  const local = useLocalIntents()
  const offer = parseFlowOffer(payload)
  const { flow } = useConversationFlow(conversationId, projectId)
  const [view, setView] = useState<'choose' | 'entry'>('choose')
  const [busy, setBusy] = useState(false)
  const exploreButton = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  // The decision was taken on THIS card (not read back from storage): the stub takes focus.
  const decidedHere = useRef(false)

  useEffect(() => {
    if (view !== 'choose' || !returnFocus.current) return
    returnFocus.current = false
    exploreButton.current?.focus({ preventScroll: true })
  }, [view])
  // The agent offered an Intent: from now on it is part of this person's interface.
  const { reveal } = useInterfaceLevel()
  const offered = !!offer
  useEffect(() => { if (offered) reveal('intent') }, [offered, reveal])

  if (!offer) return null
  const decided = messageId ? intentFor(local, messageId, intents, index, 'flow-offer') : null
  // A spec already launched from this message's rail card answers the question. The
  // launch card above already says what ran (rail, loop), so the offer steps aside
  // instead of staying clickable — or claiming a loop it didn't pick.
  if (!decided && messageId && launchedRailIntentFor(local, messageId, intents, offer.ticketId ?? null)) return null
  const handOff = messageId ? intentFor(local, messageId, intents, 0, 'flow-hand-off') : null

  const record = async (decision: Omit<AgentMessageIntent, 'at' | 'kind' | 'proposalIndex'>) => {
    if (!messageId || !conversationId) return
    decidedHere.current = true
    const intent = { kind: 'flow-offer' as const, proposalIndex: index, ...decision }
    const res = await patchAgentMessageIntent(conversationId, messageId, intent).catch(() => null)
    recordLocalIntent(messageId, res && res.ok ? res.intent : { ...intent, at: new Date().toISOString() })
  }

  if (decided) {
    return <IntentOfferStub intent={decided} handOff={handOff} flow={flow} conversationId={conversationId} takeFocus={decidedHere.current && decided.chosenMode !== 'flow'} />
  }

  const choose = async (mode: IntentMode) => {
    if (busy) return
    if (mode === 'flow') { setView('entry'); return }
    setBusy(true)
    try {
      await record({ status: 'accepted', chosenMode: 'implement', ...(offer.ticketId ? { config: { ticketId: offer.ticketId } } : {}) })
      // An existing spec goes straight to its launch; a new idea gets its spec first.
      onSend?.(offer.ticketId ? t('flow.offer.implementExistingReply', { id: offer.ticketId }) : t('flow.offer.implementReply'))
    } finally {
      setBusy(false)
    }
  }
  const dismiss = async () => {
    if (busy) return
    setBusy(true)
    try { await record({ status: 'dismissed', chosenMode: null }) } finally { setBusy(false) }
  }
  const onStarted = (started: IntentSession) => {
    void record({ status: 'accepted', chosenMode: 'flow', config: { flowId: started.id, ...(offer.ticketId ? { ticketId: offer.ticketId } : {}) } })
    focusFlowBarWhenShown(started.id)
  }

  if (view === 'entry') {
    return (
      <IntentEntryCard
        idea={offer.idea}
        title={offer.title}
        repositoryId={offer.repositoryId}
        ticketId={offer.ticketId}
        projectId={projectId}
        conversationId={conversationId}
        provider={active?.id === conversationId ? active?.provider : null}
        blockedByOpenFlow={isOpenFlow(flow)}
        openFlowId={isOpenFlow(flow) ? flow!.id : null}
        onStarted={onStarted}
        onCancel={() => { returnFocus.current = true; setView('choose') }}
      />
    )
  }

  const modeIcon = (mode: IntentMode) => (mode === 'flow' ? Waves : FileText)
  const disabled = busy || isStreaming || !messageId || !conversationId
  const labelId = `flow-offer-${messageId}-${index}`
  const hintId = `${labelId}-hint`

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      role="group"
      aria-labelledby={labelId}
      data-testid="flow-offer-card"
      className="@container my-1 overflow-hidden rounded-xl border border-border/60 bg-card/80 shadow-1"
    >
      <div className="flex items-center gap-2 border-b border-border/40 bg-surface/40 px-3.5 py-2">
        <Waves className="h-3.5 w-3.5 text-accent-intent" aria-hidden />
        <span id={labelId} className="text-strong text-foreground">{t('flow.offer.heading')}</span>
      </div>
      <div className="space-y-3 px-3.5 py-3">
        {offer.ticketId ? (
          <p data-testid="flow-offer-spec" className="flex min-w-0 items-baseline gap-1.5 text-sm text-foreground">
            <span className="shrink-0 font-mono text-xs text-muted-foreground">{t('flow.entry.existingSpec.label', { id: offer.ticketId })}</span>
            <span className="min-w-0 truncate" title={offer.title ?? offer.idea}>{offer.title ?? offer.idea}</span>
          </p>
        ) : (
          <p className="text-sm text-foreground">{offer.idea}</p>
        )}
        {offer.reason && (
          <div data-testid="flow-offer-reason" className="text-xs leading-5">
            <p className="font-medium text-muted-foreground">{t('flow.offer.why')}</p>
            <p className="text-muted-foreground">{offer.reason}</p>
          </div>
        )}
        {/* Two columns by the card's own width (a side panel stacks them), not the window's. */}
        <div className="grid gap-2 @xl:grid-cols-2">
          {FLOW_OFFER_MODES.map((mode) => {
            const Icon = modeIcon(mode)
            return (
              <button
                key={mode}
                ref={mode === 'flow' ? exploreButton : undefined}
                type="button"
                data-agent-interactive
                data-testid={`flow-offer-choose-${mode}`}
                disabled={disabled}
                aria-describedby={isStreaming ? hintId : undefined}
                onClick={() => void choose(mode)}
                className={cn(
                  'group flex flex-col items-start gap-1 rounded-lg border border-border/60 bg-surface/30 px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50',
                  mode === 'flow'
                    ? 'hover:border-accent-intent/50 hover:bg-accent-intent/10 focus-visible:ring-accent-intent/50'
                    : 'hover:border-accent-primary/50 hover:bg-accent-primary/10 focus-visible:ring-accent-primary/50',
                )}
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Icon className={cn('h-3.5 w-3.5', mode === 'flow' ? 'text-accent-intent' : 'text-accent-primary')} aria-hidden />
                  {t(`flow.offer.mode.${mode}.title`)}
                </span>
                <span className="text-xs leading-4 text-muted-foreground">{t(`flow.offer.mode.${mode}.${offer.ticketId ? 'hintExisting' : 'hint'}`)}</span>
              </button>
            )
          })}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p id={hintId} className="min-w-0 text-xs text-muted-foreground" data-testid="flow-offer-streaming-hint">
            {isStreaming ? t('flow.offer.waitForReply') : null}
          </p>
          <button type="button" data-agent-interactive data-testid="flow-offer-dismiss" disabled={disabled} onClick={() => void dismiss()} className="shrink-0 rounded-md px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-intent/50 disabled:opacity-50">
            {t('flow.offer.notNow')}
          </button>
        </div>
      </div>
    </motion.div>
  )
}

/** Flows whose hand-off slide already played (no replay on remount). */
const slidFlows = new Set<string>()

/**
 * Peak: the hand-off chip slides along a short track to its rail station.
 * 300 ms; static under reduced motion and on replays.
 */
function HandOffTrack({ flowId }: { flowId: string }) {
  const [slid, setSlid] = useState(() => slidFlows.has(flowId))
  useEffect(() => {
    if (slid) return
    slidFlows.add(flowId)
    const id = window.setTimeout(() => setSlid(true), 16)
    return () => window.clearTimeout(id)
  }, [flowId, slid])
  return (
    <span data-testid="flow-hand-off-track" data-arrived={slid ? 'true' : 'false'} aria-hidden className="relative inline-flex h-3 w-24 shrink-0 items-center">
      <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border" />
      <span
        className={cn(
          'absolute left-0 top-1/2 h-1.5 w-6 -translate-y-1/2 rounded-full bg-gradient-to-r from-accent-intent to-[var(--color-rail-end)]',
          'transition-transform duration-[var(--duration-slow)] ease-[var(--ease-rail)] motion-reduce:transition-none',
          slid && 'translate-x-[4.5rem]',
        )}
      />
    </span>
  )
}

/** Frozen record of the decision (and of the Intent's hand-off when it happened). */
function IntentOfferStub({ intent, handOff, flow, conversationId, takeFocus = false }: { intent: AgentMessageIntent; handOff: AgentMessageIntent | null; flow: IntentSession | null; conversationId: string | null; takeFocus?: boolean }) {
  const { t } = useTranslation('agent')
  const dismissed = intent.status === 'dismissed'
  const chosen = intent.chosenMode ?? null
  const stub = useRef<HTMLDivElement>(null)
  const text = dismissed ? t('flow.offer.stub.dismissed') : chosen === 'flow' ? null : t('flow.offer.stub.implement')
  // The card the person was inside just unmounted: the stub takes the focus and
  // the decision is said through the strip's live region (none of its own).
  useEffect(() => {
    if (!takeFocus) return
    stub.current?.focus({ preventScroll: true })
    if (text) announceFlow(conversationId, text)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the stub replaces the card
  }, [takeFocus])
  // The hand-off record links to its run card (the shared card focus bus).
  const launched = !dismissed && chosen === 'flow' && handOff?.status === 'launched'
  const runTarget = launched
    ? { prDeliveryId: handOff!.prDeliveryId ?? (flow && flow.id === intent.config?.flowId ? flow.deliveryId : null), runIds: handOff!.runIds ?? [] }
    : null
  const flowLabel = handOff && handOff.status === 'launched'
    ? t('flow.offer.stub.handedOff', { rail: typeof handOff.railIndex === 'number' ? handOff.railIndex + 1 : '?' })
    : flow && flow.id === intent.config?.flowId
      ? t(`flow.offer.stub.state.${flow.state}`)
      : t('flow.offer.stub.flow')
  const Icon = dismissed ? Ban : chosen === 'flow' ? Waves : chosen === 'implement' ? Hammer : CheckCircle2
  return (
    <div
      ref={stub}
      tabIndex={-1}
      data-testid={`flow-offer-stub-${dismissed ? 'dismissed' : chosen ?? 'accepted'}`}
      className={cn(
        'my-1 flex items-center gap-2 rounded-xl border px-3 py-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50',
        dismissed ? 'border-border/50 bg-surface/40 text-muted-foreground' : chosen === 'flow' ? 'border-accent-intent/30 bg-accent-intent/[0.06] text-foreground' : 'border-accent-primary/30 bg-accent-primary/[0.06] text-foreground',
      )}
    >
      <Icon className={cn('h-3.5 w-3.5 shrink-0', chosen === 'flow' && !dismissed ? 'text-accent-intent' : dismissed ? '' : 'text-accent-primary')} aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {dismissed ? t('flow.offer.stub.dismissed') : chosen === 'flow' ? flowLabel : t('flow.offer.stub.implement')}
      </span>
      {launched && typeof handOff?.railIndex === 'number' && (
        <HandOffTrack flowId={String(intent.config?.flowId ?? '')} />
      )}
      {runTarget && (runTarget.prDeliveryId || runTarget.runIds.length > 0) && (
        <button
          type="button"
          data-agent-interactive
          data-testid="flow-offer-stub-view-run"
          onClick={() => focusPrCard({ prDeliveryId: runTarget.prDeliveryId, runIds: runTarget.runIds, conversationId })}
          className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 text-label text-accent-intent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-intent/50"
        >
          {t('flow.offer.stub.viewRun')}
          <ArrowUpRight className="h-3 w-3" aria-hidden />
        </button>
      )}
    </div>
  )
}

/** The rail launch recorded on this message for `ticketId` (any launch when the offer names no spec). */
export function launchedRailIntentFor(
  local: ReadonlyMap<string, readonly AgentMessageIntent[]>,
  messageId: string,
  persisted: readonly AgentMessageIntent[] | null | undefined,
  ticketId: number | null,
): AgentMessageIntent | null {
  const all = [...(local.get(messageId) ?? []), ...(persisted ?? [])]
  return all.find((i) => {
    if ((i.kind ?? 'rail-launch') !== 'rail-launch' || i.status !== 'launched') return false
    if (ticketId == null) return true
    const ids = i.config?.ticketIds
    return !Array.isArray(ids) || ids.length === 0 || ids.map(Number).includes(ticketId)
  }) ?? null
}
