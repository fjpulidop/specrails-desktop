/** What the person's other computers have spent, beside what this one says of itself: the server's own rule (`spent-elsewhere.ts`), over what the demo knows of each one. */
import { appSpentElsewhere, bindSpentElsewhere, limitsReach, projectSpentElsewhere, spentElsewhereOn, wholeDays, type DayWindow, type ElsewhereFilters } from '../../../../server/modules/accounting/runtime/spent-elsewhere'
import { localDayOf } from '../../../../server/util/local-day'

interface Stretch { from: number; to: number }
/** They tell whole days. */
const daysOf = ({ from, to }: Stretch): DayWindow => wholeDays(new Date(from).toISOString(), new Date(to).toISOString(), -new Date().getTimezoneOffset())
const today = (): string => localDayOf(new Date())

export const bind = bindSpentElsewhere
export const ofProject = (projectId: string, filters: ElsewhereFilters, now: Stretch, before: Stretch) => projectSpentElsewhere(projectId, filters, daysOf(now), daysOf(before), today())
export function ofApp(projectIds: string[], now: Stretch) {
  const elsewhere = appSpentElsewhere(projectIds, daysOf(now), today())
  return elsewhere ? { elsewhere } : {}
}
export const ofLimits = limitsReach
export const ofToday = (projectIds: string[], inApp: boolean) => ({ ...limitsReach(projectIds), ...spentElsewhereOn(projectIds, today(), inApp) })
