// Where a Spec or a chain is built: on this computer, or on another one of the person's. That one is asked what it has
// before anything is launched on it, and its own answer is what is shown: here nobody knows what is installed there.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { useNow } from '../../../../hooks/useNow'
import { cn } from '../../../../lib/utils'
import { OrderStatus } from '../../../cloud-profiles/components/OrderStatus'
import { useCloud } from '../../../cloud-profiles/hooks/useCloud'
import { useOrders } from '../../../cloud-profiles/hooks/useOrders'
import { cloudApi, type CloudError } from '../../../cloud-profiles/lib/cloud-api'
import { goneSince, refusalWords, sinceWords } from '../../../cloud-profiles/lib/cloud-words'
import { askable, isOpen, isWaiting, orderWhyWords, type WhyNotAsked } from '../../../cloud-profiles/lib/order-words'
import type { ComputerView, Engine, OrderCheck, OrderView } from '../../../cloud-profiles/lib/types'
import { AgentRuntimeSelector } from '../../../missions/components/AgentRuntimeSelector'
import { defaultReasoningEffortForProvider, reasoningEffortsForProvider } from '../../../providers/lib/provider-capabilities'

/** A computer that takes orders looks for them every 15 s: one that has said nothing for longer is not at it. */
const ANSWERS_WITHIN_MS = 45_000

interface Other { computer: ComputerView; why: WhyNotAsked | null }
export interface Where {
  /** The other ones it could be built on. None: there is nothing to choose, and it is built here as always. */
  others: Other[]
  /** The one that was chosen; null: this one. */
  computer: ComputerView | null
  /** The one that was chosen is not there any more. It is not this one instead until the person says so. */
  gone: boolean
  choose: (computerId: string | null) => void
  engine: Engine | null
  setEngine: (engine: Engine | null) => void
  /** What was asked of it before launching, and how that goes. */
  check: OrderView | null
  /** It could not even be asked. */
  refusal: CloudError | null
  askAgain: () => void
  /** Of what was launched there already. */
  orders: OrderView[]
  /** It can be launched where it says. Always true of this computer, which has its own conditions. */
  canLaunch: boolean
  busy: boolean
  /** Asks the other computer to build it. False: it was refused, and why has been told. */
  launch: () => Promise<boolean>
}

/**
 * `item`: `spec/7`, `chain/K1`. `only`: just this computer of the others, which is the one that has it. Each opening starts from
 * `initial`, and from this computer without it.
 */
export function useWhere(projectId: string, item: string, open: boolean, { initial = null, only }: { initial?: string | null; only?: string } = {}): Where {
  const computers = useCloud((cloud) => cloud.computers), projects = useCloud((cloud) => cloud.projects), ordered = useCloud((cloud) => cloud.orders)
  const { orders, busy, asked, ask } = useOrders(projectId, item)
  const [chosen, setChosen] = useState<string | null>(initial)
  const [engine, setEngine] = useState<Engine | null>(null)
  const [checked, setChecked] = useState<OrderView | null>(null)
  const [refusal, setRefusal] = useState<CloudError | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => { if (open) { setChosen(initial); setEngine(null) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const others = open ? computers.flatMap(({ id }) => { const one = only && only !== id ? null : askable({ computers, projects, orders: ordered }, id, projectId); return one ? [one] : [] }) : []
  const place = others.find(({ computer }) => computer.id === chosen) ?? null, gone = open && chosen !== null && !place, to = place && !place.why ? place.computer.id : null
  // It looks and changes nothing. Once nobody waits for the answer, it is taken back.
  const last = useRef<OrderView | null>(null)
  useEffect(() => {
    if (!to) return
    let live = true
    const drop = (order: OrderView | null): void => { if (order && isWaiting(order)) void cloudApi.cancelOrder(order.id).catch(() => undefined) }
    void cloudApi.sendOrder({ to, projectId, kind: 'check', item }).then(({ order }) => { if (live) setChecked(order); else drop(order) }, (error: CloudError) => { if (live) setRefusal(error) })
    return () => { live = false; drop(last.current); last.current = null; setChecked(null); setRefusal(null) }
  }, [to, projectId, item, round])
  const check = checked ? ordered.sent.find(({ id }) => id === checked.id) ?? checked : null
  last.current = check

  const found = check?.state === 'done' ? check.check : undefined, kind = item.startsWith('chain/') ? 'chain.launch' : 'spec.start'
  return {
    others, computer: place?.computer ?? null, gone, choose: (id) => { setChosen(id); setEngine(null) }, engine, setEngine, check, refusal, askAgain: () => setRound((n) => n + 1), orders,
    canLaunch: !gone && (!place || (!place.why && !asked(kind) && (!found || (found.agents.length > 0 && found.item !== 'missing')))),
    busy: busy !== null,
    launch: async () => !!to && !!(await ask({ to, kind, ...(engine ? { engine } : {}) })),
  }
}

/** The choice, with what the other computer says of itself. `here` false: another one has it, and to build it here it is continued here. `holder`: who is building it now, so that it is said that it stops. */
export function WhereToBuild({ where, here = true, holder }: { where: Where; here?: boolean; holder?: 'here' | { id: string; name: string } }) {
  const { t } = useTranslation('cloudProfiles')
  const group = useId(), { others, computer, gone, choose } = where
  if (!others.length && !(gone && here)) return null
  const from = !computer || holder === undefined ? '' : holder === 'here' ? t('orders.where.begunHere') : holder.id !== computer.id ? t('orders.where.begun', { computer: holder.name }) : ''
  const row = (id: string | null, name: string, note: string, disabled = false): ReactNode => (
    <label key={id ?? 'here'} className={cn('flex items-start gap-2.5 rounded-control px-2 py-1.5', disabled ? 'opacity-70' : 'cursor-pointer hover:bg-muted')}>
      <input type="radio" name={group} checked={!gone && (computer?.id ?? null) === id} disabled={disabled} onChange={() => choose(id)} aria-labelledby={`${group}-${id}-name`} aria-describedby={note ? `${group}-${id}` : undefined} data-testid={`where-${id ?? 'here'}`} className="mt-0.5 h-4 w-4 shrink-0 accent-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <span className="min-w-0 flex-1">
        <span id={`${group}-${id}-name`} className="block break-words text-body text-foreground">{name}</span>
        {note && <span id={`${group}-${id}`} className="block break-words text-caption text-muted-foreground">{note}</span>}
      </span>
    </label>
  )
  return (
    <section className="space-y-2 border-b border-border/50 pb-3 pt-1" data-testid="where-to-build">
      <fieldset className="min-w-0">
        <legend className="mb-1 text-label text-foreground">{t('orders.where.title')}</legend>
        {here && row(null, t('orders.where.here'), '')}
        {others.map(({ computer: one, why }) => { const since = goneSince(one.lastSeenAt); return row(one.id, one.name, [since ? t('computers.lastSeen', { when: sinceWords(since) }) : t('orders.where.now'), why && t(`orders.where.${why}`)].filter(Boolean).join(' · '), why !== null) })}
      </fieldset>
      {gone && <p role="status" className="text-body text-accent-warning" data-testid="where-gone">{t('orders.where.gone')}</p>}
      {computer && (
        <div className="space-y-2 rounded-card border border-border bg-muted/40 px-3 py-2.5 text-body">
          <ThereSays where={where} computer={computer} isHolder={holder !== undefined && holder !== 'here' && holder.id === computer.id} />
          <p className="text-caption text-muted-foreground">{t('orders.where.alone')}{from && ` ${from}`}</p>
          <OrderStatus orders={where.orders.filter(isOpen)} />
        </div>
      )}
    </section>
  )
}

/** What the other computer has to build it with, as it says it itself. */
function ThereSays({ where: { check, refusal, askAgain, engine, setEngine }, computer, isHolder }: { where: Where; computer: ComputerView; isHolder: boolean }) {
  const { t } = useTranslation('cloudProfiles')
  const waits = !refusal && (!check || isOpen(check)), now = useNow(5_000, waits), since = useRef(Date.now())
  useEffect(() => { since.current = Date.now() }, [check?.id])
  const silent = waits && (goneSince(computer.lastSeenAt, now) !== null || now - since.current > ANSWERS_WITHIN_MS)
  const again = <Button type="button" variant="ghost" size="sm" onClick={askAgain} data-testid="where-again">{t('orders.where.again')}</Button>
  const found = check?.state === 'done' ? check.check : undefined
  if (!found) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 text-muted-foreground" data-testid="where-asking" data-state={waits ? silent ? 'silent' : 'asking' : 'refused'}>
        {waits && !silent && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />}
        <p className="min-w-[12rem] flex-1">{refusal ? refusalWords(t, refusal.code, refusal.detail) : !waits ? orderWhyWords(t, check!) || t('orders.where.noAnswer', { computer: computer.name }) : t(silent ? 'orders.where.noAnswer' : 'orders.where.asking', { computer: computer.name })}</p>
        {!waits && again}
      </div>
    )
  }
  const { missing: { tools, variables, repositories, unchecked }, places, agents } = found
  const lacks = [...tools.map(({ name, why }) => (why === 'signed_out' || why === 'too_old' ? `${name} (${t(`missing.why.${why}`)})` : name)), ...variables, ...repositories]
  const lines = [
    found.item === 'missing' ? t('orders.where.item.missing') : found.item === 'here' && !isHolder ? t('orders.where.item.here') : '',
    lacks.length ? t('orders.where.lacks', { names: lacks.join(', ') }) : unchecked ? '' : t('orders.where.nothingMissing'),
    unchecked ? t('orders.where.unchecked') : '',
    !agents.length ? t('orders.where.noAgent') : '',
    places.taken < places.total ? t('orders.where.places', { taken: places.taken, total: places.total }) : t('orders.where.full'),
  ].filter(Boolean)
  return (
    <div className="space-y-2" data-testid="where-says">
      <ul role="status" className="space-y-1">{lines.map((line) => <li key={line} className="break-words text-foreground">{line}</li>)}</ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {agents.length > 0 && <AgentThere agents={agents} engine={engine} onEngine={setEngine} />}
        {again}
      </div>
    </div>
  )
}

/** Which of its agents builds it, with its models: the ones of that computer. Untouched, it is the one that computer would use. */
function AgentThere({ agents, engine, onEngine }: { agents: OrderCheck['agents']; engine: Engine | null; onEngine: (engine: Engine) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const agent = agents.find(({ id }) => id === engine?.provider) ?? agents.find(({ usual }) => usual) ?? agents[0]!
  const model = engine?.model ?? agent.models.find(({ usual }) => usual)?.id ?? agent.models[0]?.id ?? ''
  const known = reasoningEffortsForProvider(agent.id, model) as readonly string[], efforts = agent.efforts.filter((effort) => known.includes(effort))
  const usual = defaultReasoningEffortForProvider(agent.id, model) ?? '', effort = engine?.effort && efforts.includes(engine.effort) ? engine.effort : usual
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2" data-testid="where-agent">
      <span className="text-label text-foreground">{t('orders.where.agent')}</span>
      <span className="text-body text-muted-foreground">{agent.name}</span>
      <AgentRuntimeSelector provider={agent.id} providers={agents.map(({ id, name }) => ({ value: id, label: name }))} models={agent.models.map(({ id, name }) => ({ value: id, label: name }))} model={model}
        efforts={efforts} effort={effort} defaultEffort={usual} status="ready" customModelAliases={false}
        onProvider={(provider) => onEngine({ provider })}
        onModel={(value) => onEngine({ provider: agent.id, model: value })}
        onEffort={(value) => onEngine({ provider: agent.id, ...(model ? { model } : {}), ...(value ? { effort: value } : {}) })} />
    </div>
  )
}
