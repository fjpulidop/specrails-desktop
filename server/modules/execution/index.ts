// Limits on spend (daily, weekly and monthly caps) and the environment an agent process is given.
export { dailyBudgetResetsAt, localDayStartIso, type DailyBudgetRejection } from './domain/daily-budget'
export {
  AGENT_ENV_BASE_ALLOWLIST,
  AGENT_ENV_SPECRAILS_ALLOWLIST,
  AGENT_ENV_WINDOWS_ALLOWLIST,
  buildAgentEnv,
  minimalAgentEnvNames,
  type AgentEnvMode,
} from './domain/agent-env'
export { isCapExceeded, periodResetsAtIso, periodStartIso, type CapPeriod, type CapStatus } from './domain/spend-caps'
