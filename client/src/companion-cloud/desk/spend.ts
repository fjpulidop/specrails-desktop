/**
 * What the computers say that they spent, in the answers of the analytics. A phone spends nothing: the part of whoever
 * answers is empty, and says so (`nobodyHere`).
 */
import { bindSpentElsewhere, appSpentElsewhere, dayAt, projectSpentElsewhere, spentElsewhereOn, wholeDays } from '../../../../server/modules/accounting/runtime/spent-elsewhere'
import { daysWithin, resolveBounds, resolveRange, type Period } from '../../../../server/modules/accounting/runtime/spend-periods'
import { spentBetween } from '../../../../server/modules/cloud-profiles/runtime/spend-between'
import { localDayOf } from '../../../../server/util/local-day'
import type { Computers } from './computers'
import type { Projects } from './projects'

const NOTHING = { totalCostUsd: 0, estimatedCostUsd: 0, pricedRuns: 0, unpricedRuns: 0 }
const told = <Spent extends object>(elsewhere: Spent | undefined): { elsewhere?: Spent & { nobodyHere: true } } => elsewhere ? { elsewhere: { ...elsewhere, nobodyHere: true } } : {}

export function createSpend(projects: Projects, computers: Computers, now: () => number = Date.now) {
  const today = (): string => localDayOf(new Date(now())), ids = (): string[] => projects.all().map(({ row }) => row.id)
  return {
    /** From here on the analytics of the server ask these documents. */
    bind(): void {
      bindSpentElsewhere({ isShared: id => !!projects.get(id), between: (id, from, to) => spentBetween(projects.get(id)?.spend ?? [], from, to, computers.nameOf) })
    },
    /** `GET /projects/:id/spending`. By day, category, engine and model, which is what a computer says: not by Spec, nor by mission. */
    ofProject(id: string, { period, from, to, tzOffsetMinutes, provider }: Record<string, string | undefined>): Record<string, unknown> {
      const offset = Number(tzOffsetMinutes ?? 0) || 0, range = resolveRange({ period: period as Period | undefined, from, to, tzOffsetMinutes: offset }, new Date(now()))
      const { elsewhere } = projectSpentElsewhere(id, provider ? { provider: provider.split(',') } : {}, wholeDays(range.from, range.to, offset), wholeDays(range.prevFrom, range.prevTo, offset), dayAt(now(), offset))
      return {
        summary: { totalCostUsd: 0, totalEstimatedCostUsd: 0, totalRuns: 0, pricedRuns: 0, unpricedRuns: 0, prevTotalCostUsd: 0, prevUnpricedRuns: 0, deltaPct: null, totalTokens: 0 },
        byCategory: [], byProvider: [], byModel: [], dailyTimeline: [], ...told(elsewhere),
      }
    },
    /** `GET /analytics`: all the projects together. */
    ofAll({ period = '30d', from, to }: Record<string, string | undefined>): Record<string, unknown> {
      const { current, label } = resolveBounds({ period: period as Period, ...(from ? { from } : {}), ...(to ? { to } : {}) })
      return {
        period: { label, ...current }, kpi: { ...NOTHING, costToday: 0, estimatedCostToday: 0 }, projectBreakdown: [], costTimeline: [], byCategory: [],
        ...told(appSpentElsewhere(ids(), daysWithin(current), today())),
      }
    },
    /** Of `GET /budget`, what was spent today. */
    today: (): Record<string, unknown> => ({ costToday: 0, ...spentElsewhereOn(ids(), today()) }),
  }
}
export type Spend = ReturnType<typeof createSpend>
