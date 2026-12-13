import { API_ORIGIN } from '../../../lib/origin'

/**
 * `GET|PATCH /api/user-environment` (server/modules/user-environment): the
 * person's own Claude Code / Codex setup and what Specrails sessions honour
 * of it. Counts and names only. Parsing is tolerant: a partial or older
 * response reads as "nothing found", never as an error.
 */
export interface NamedCount { count: number; names: string[] }

export interface ScopeInventory {
  instructions: boolean
  mcpServers: NamedCount
  skills: NamedCount
  commands: NamedCount
  agents: NamedCount
  plugins: NamedCount
  hooks: { count: number; events: string[] }
}

export type SessionCarry = 'native' | 'carried' | 'off'

export interface EnvironmentConflict { code: string; yours: string | null }

export interface ProviderEnvironment {
  provider: string
  displayName: string
  format: 'claude-code' | 'codex' | string
  detected: boolean
  home: string
  sessions: SessionCarry
  user: ScopeInventory
  project: ScopeInventory | null
  conflicts: EnvironmentConflict[]
}

export interface UserEnvironment {
  carry: boolean
  providers: ProviderEnvironment[]
}

export const SCOPE_KINDS = ['mcpServers', 'skills', 'commands', 'agents', 'plugins'] as const
export type ScopeKind = (typeof SCOPE_KINDS)[number]

const ENDPOINT = `${API_ORIGIN}/api/user-environment`

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function namedCount(value: unknown): NamedCount {
  const raw = record(value)
  const names = Array.isArray(raw.names) ? raw.names.filter((name): name is string => typeof name === 'string') : []
  return { count: typeof raw.count === 'number' && raw.count >= 0 ? raw.count : names.length, names }
}

function scope(value: unknown): ScopeInventory {
  const raw = record(value)
  const hooks = record(raw.hooks)
  return {
    instructions: raw.instructions === true,
    mcpServers: namedCount(raw.mcpServers),
    skills: namedCount(raw.skills),
    commands: namedCount(raw.commands),
    agents: namedCount(raw.agents),
    plugins: namedCount(raw.plugins),
    hooks: {
      count: typeof hooks.count === 'number' && hooks.count >= 0 ? hooks.count : 0,
      events: Array.isArray(hooks.events) ? hooks.events.filter((event): event is string => typeof event === 'string') : [],
    },
  }
}

export function toUserEnvironment(raw: unknown): UserEnvironment {
  const body = record(raw)
  const providers = Array.isArray(body.providers) ? body.providers.map(record) : []
  return {
    carry: body.carry !== false,
    providers: providers.filter((provider) => typeof provider.provider === 'string').map((provider) => ({
      provider: provider.provider as string,
      displayName: typeof provider.displayName === 'string' ? provider.displayName : provider.provider as string,
      format: typeof provider.format === 'string' ? provider.format : '',
      detected: provider.detected === true,
      home: typeof provider.home === 'string' ? provider.home : '',
      sessions: provider.sessions === 'native' || provider.sessions === 'off' ? provider.sessions : 'carried',
      user: scope(provider.user),
      project: provider.project ? scope(provider.project) : null,
      conflicts: Array.isArray(provider.conflicts)
        ? provider.conflicts.map(record).filter((conflict) => typeof conflict.code === 'string').map((conflict) => ({ code: conflict.code as string, yours: typeof conflict.yours === 'string' ? conflict.yours : null }))
        : [],
    })),
  }
}

export async function fetchUserEnvironment(projectId: string | null, signal?: AbortSignal): Promise<UserEnvironment> {
  const res = await fetch(`${ENDPOINT}${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return toUserEnvironment(await res.json())
}

export async function saveCarry(carry: boolean): Promise<UserEnvironment> {
  const res = await fetch(ENDPOINT, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ carry }) })
  const data = await res.json().catch(() => null) as { error?: string } | null
  if (!res.ok || !data) throw new Error(data?.error ?? `HTTP ${res.status}`)
  return toUserEnvironment(data)
}

/** Whether a provider's own setup has anything worth a mention. */
export function hasSetup(scope: ScopeInventory): boolean {
  return scope.instructions || scope.hooks.count > 0 || SCOPE_KINDS.some((kind) => scope[kind].count > 0)
}
