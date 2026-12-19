/** Stable database API. Implementations live in domain-specific repositories.
 * Repositories receive their connection explicitly; only connection.ts opens it. */
export type { DbInstance } from './db/types'
export { initDb } from './db/connection'
export { WORKTREE_ENV_NAME_RE, getProjectSettings, updateProjectSettings } from './db/settings'
