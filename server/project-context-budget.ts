/**
 * Limit admission for one project: binds the cap readers to THIS project's
 * connection plus the app-wide snapshots the registry computes, so every reader
 * sees the same state.
 */
import type { DbInstance } from './db'
import type { CapPeriod, CapStatus, DailyBudgetRejection } from './modules/execution'
import { createDailyBudgetGate, createDailyBudgetHeadroom, readCapStatuses, type DailyBudgetHeadroom } from './modules/execution/runtime/daily-budget-gate'

type BudgetSnapshot = { budget: number | null; totalSpend: number }

interface ProjectBudgetGates {
  dailyBudgetRejection: () => DailyBudgetRejection | null
  dailyBudgetHeadroom: () => DailyBudgetHeadroom | null
  budgetCaps: (at?: Date) => CapStatus[]
}

export function createProjectBudgetGates(deps: {
  db: DbInstance
  projectId: string
  desktopDb: DbInstance
  desktopDailyBudget: () => BudgetSnapshot
  desktopPeriodBudget: (period: Exclude<CapPeriod, 'day'>, at: Date) => BudgetSnapshot
}): ProjectBudgetGates {
  const capOptions = { db: deps.db, projectId: deps.projectId, appLedgerDb: deps.desktopDb, desktop: () => deps.desktopDailyBudget(), desktopPeriod: (period: Exclude<CapPeriod, 'day'>, at: Date) => deps.desktopPeriodBudget(period, at) }
  return {
    dailyBudgetRejection: createDailyBudgetGate(capOptions),
    dailyBudgetHeadroom: createDailyBudgetHeadroom(capOptions),
    budgetCaps: (at: Date = new Date()): CapStatus[] => readCapStatuses(capOptions, at),
  }
}
