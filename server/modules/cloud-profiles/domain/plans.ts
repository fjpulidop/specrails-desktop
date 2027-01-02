/**
 * What a computer says of the plans that its agents run on, and of what each agent of a mission has used, for whoever looks from a phone
 * through the cloud. It is only to be shown: nothing is let or stopped because of it.
 *
 * It runs in a browser too: nothing of Node here.
 */
import type { MissionUsage as AgentsUsage } from '../../accounting/runtime/mission-usage'
import type { ProviderQuotaView } from '../../provider-quota/domain'
import { withFreshness } from '../../subscription-usage/application'
import { providerBilling, type ProviderBilling, type ProviderUsage, type UsageSnapshot } from '../../subscription-usage/domain'
import type { Json } from './contract'

type Meters = Pick<ProviderUsage, 'providerId' | 'availability' | 'plan' | 'windows' | 'spend' | 'observedAt' | 'issue'>
/** A provider as a computer says it. */
export interface PlanSaid extends Meters {
  /** That computer goes on seeing it so. Absent: it was so at `observedAt`, and it is not known since. */
  fresh?: true
  billing: ProviderBilling
}
export interface PlansSaid { providers: PlanSaid[]; limits: ProviderQuotaView[] }
/** The usage of the agents of a mission, without what is of the computer (its sessions) or of the moment (how each provider is paid). */
export type AgentsSaid = Omit<AgentsUsage, 'conversationId' | 'flowId' | 'measuredAt' | 'headline' | 'billing' | 'agents'> & { billing: string[]; agents: Array<Omit<AgentsUsage['agents'][number], 'coreSessionId' | 'flowId'>> }

const FRESH_MS = 5 * 60_000
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const whole = (value: number | null): number | null => value === null ? null : Math.round(value)

/** Of what was never read since the app began, what was said before goes on, as something old, with why it is not read if that is known. */
export function plansNow({ providers }: UsageSnapshot, limits: readonly ProviderQuotaView[], before: PlansSaid | undefined, env: Record<string, string | undefined>, now: number): PlansSaid {
  return {
    providers: providers.flatMap(row => {
      const { providerId, availability, plan, windows, spend, observedAt, issue } = row
      // A session that is closed is known; a reading that has not come yet is not.
      const isKnown = observedAt !== null || availability === 'signed-out' || availability === 'unsupported-auth'
      if (!isKnown) {
        const { fresh: _fresh, ...last } = (before?.providers.find(known => known.providerId === providerId) ?? {}) as Partial<PlanSaid>
        if (issue?.code !== 'sign-in-expired') return last.providerId ? [last as PlanSaid] : []
        // What was read before is of the same person, who goes on being signed in. That they were not is no longer so.
        if (last.observedAt) return [{ ...last, issue } as PlanSaid]
      }
      const isFresh = observedAt !== null && now - Date.parse(observedAt) < FRESH_MS && row.refreshState !== 'error'
      return [{ providerId, availability, plan, windows: windows.map(window => ({ ...window, usedPercent: whole(window.usedPercent) })), spend, observedAt, issue, ...(isFresh && { fresh: true as const }), billing: providerBilling({ providers } as UsageSnapshot, providerId, env) }]
    }),
    limits: limits.filter(({ level }) => level !== 'unknown').map(view => ({ ...view, usedPercent: whole(view.usedPercent), windows: [] })),
  }
}
/** When it was read is not news. */
export const samePlans = (one: PlansSaid, other: PlansSaid): boolean => {
  const said = (plans: PlansSaid): string => JSON.stringify(plans, (key, value: unknown) => key === 'observedAt' ? undefined : value)
  return said(one) === said(other)
}
/** Who can work and who cannot is told at once; how much is left can wait for a moment. */
export const isUrgent = (one: PlansSaid, other: PlansSaid): boolean => {
  const said = ({ providers, limits }: PlansSaid): string => JSON.stringify([providers.map(({ providerId, availability }) => [providerId, availability]), limits.map(({ providerId, level, rejectedUntil }) => [providerId, level === 'rejected', rejectedUntil])])
  return said(one) !== said(other)
}

/** Undefined: nothing that can be shown, as with an earlier Specrails. */
export function plansSaid(content: unknown): PlansSaid | undefined {
  if (!isObject(content) || !Array.isArray(content.providers) || !Array.isArray(content.limits)) return undefined
  return {
    providers: content.providers.filter(row => isObject(row) && typeof row.providerId === 'string' && Array.isArray(row.windows) && isObject(row.billing)) as PlanSaid[],
    limits: content.limits.filter(row => isObject(row) && typeof row.providerId === 'string') as ProviderQuotaView[],
  }
}
/** As `GET /subscription-usage` would say it there. `seenAt`: when that computer was heard of last; `isThere`: a moment ago. */
export function metersFromAfar({ providers }: PlansSaid, { seenAt, isThere }: { seenAt: number; isThere: boolean }, now: number): UsageSnapshot {
  return {
    scope: 'machine', instanceId: 'cloud', revision: 0,
    providers: providers.map(({ fresh, billing: _billing, ...row }) => withFreshness({
      ...row, installed: true, generation: '', refreshState: 'idle', source: null, attemptedAt: null, retryAt: null, freshness: 'unknown',
      ...(fresh && row.observedAt !== null && { observedAt: new Date(isThere ? now : Math.max(seenAt, Date.parse(row.observedAt))).toISOString() }),
    }, now)),
  }
}

/** What each agent used, on its way out. */
export function agentsSaid({ totals, mainContext, mainContextAgent, agents, counts, coverage, billing }: AgentsUsage): AgentsSaid {
  return {
    totals, mainContext, mainContextAgent, counts, coverage, billing: billing.map(({ provider }) => provider),
    agents: agents.map(({ coreSessionId: _session, flowId: _flow, description, planStep, ...agent }) => ({ ...agent, description: description?.slice(0, 160) ?? null, planStep: planStep?.slice(0, 160) ?? null })),
  }
}
/** As `GET /agent/conversations/:id/usage` says it there. `plans`: the ones of the computer that wrote it. */
export function agentsFromAfar(conversationId: string, said: Json, plans: PlansSaid | null): AgentsUsage | null {
  if (!isObject(said) || !isObject(said.totals) || !Array.isArray(said.agents) || !Array.isArray(said.billing)) return null
  const { billing: names, agents, ...rest } = said as unknown as AgentsSaid
  const billing = names.map(provider => ({ provider, ...(plans?.providers.find(({ providerId }) => providerId === provider)?.billing ?? { billing: 'unknown' as const, plan: null }) }))
  return {
    ...rest, conversationId, flowId: null, measuredAt: '', billing, headline: billing.some(entry => entry.billing === 'api') ? 'cost' : 'tokens',
    agents: agents.map(agent => ({ ...agent, coreSessionId: null, flowId: null })),
  }
}
