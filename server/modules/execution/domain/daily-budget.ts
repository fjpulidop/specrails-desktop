/**
 * Daily budget vocabulary shared by every cost-incurring admission door (a
 * Spec built alone, a chain launch). Pure: callers supply the clock.
 */
export type DailyBudgetScope = 'project' | 'desktop'

/** One scope's configured daily budget and what the day spent. */
export interface BudgetSnapshot { budget: number | null; totalSpend: number }

/** The stable 409 body every launch/resume door returns while over budget. */
export interface DailyBudgetRejection {
  error: 'daily_budget_exceeded'
  scope: DailyBudgetScope
  /**
   * Which cap was reached. Absent = the daily budget (the historical body, byte
   * identical); `week`/`month` are the longer caps.
   */
  period?: 'week' | 'month'
  budgetUsd: number
  spentUsd: number
  /** When the spend window rolls over (ISO). Raising the budget also clears it. */
  resetsAt: string | null
  detail: string
  action: string
}

/** Local calendar-day start as a UTC ISO instant (comparable to `started_at`). */
export function localDayStartIso(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
}

/**
 * The project budget sums the user's LOCAL day; the app-wide budget sums the
 * UTC day (`date('now')`). Each scope reports the boundary it actually uses.
 */
export function dailyBudgetResetsAt(scope: DailyBudgetScope, now: Date): string {
  return scope === 'project'
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString()
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString()
}

export function isDailyBudgetExceeded(snapshot: { budget: number | null; totalSpend: number } | null): snapshot is { budget: number; totalSpend: number } {
  return snapshot?.budget != null && snapshot.budget > 0 && snapshot.totalSpend >= snapshot.budget
}
