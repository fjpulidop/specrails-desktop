import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, Users } from 'lucide-react'
import { getApiBase } from '../../../lib/api'
import { API_ORIGIN } from '../../../lib/origin'
import { useDesktop } from '../../../hooks/useDesktop'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { Switch } from '../../../components/ui/switch'
import { Skeleton } from '../../../components/ui/skeleton'
import { notifyError } from '../../../lib/notify-error'

// ─── Helper roles and MCP servers (advanced, optional) ─────────────────────────
// Zero-config: nothing here is needed. Helpers (the agents a mission delegates
// to) run on the mission's own model unless the app routing is "tiered" or a
// project/mission says otherwise; the mission picker keeps governing the main
// agent. MCP servers: the app's "Connectors in missions" list unless a project
// narrows it to the servers it actually needs.

export const HELPER_ROLES = ['builder', 'verifier', 'runner', 'scribe'] as const
/** Helpers that are off until turned on (the server's `OPT_IN_AGENT_ROLE_IDS`); the others are on until turned off. */
const OPT_IN_ROLES: readonly string[] = []
/** Helpers whose switch needs a line saying what it does and costs. */
const HINTED_ROLES: readonly string[] = ['scribe']
const roleEnabled = (role: string, setting: { enabled?: boolean }): boolean => setting.enabled ?? !OPT_IN_ROLES.includes(role)
type HelperRole = (typeof HELPER_ROLES)[number]
type RoleSetting = { enabled?: boolean; model?: string; effort?: string }
type RolesSetting = Partial<Record<HelperRole, RoleSetting>>
type McpSetting = { mode: 'app' } | { mode: 'only'; names: string[] }

const DEFAULT = '__default__'
const MODEL_CHOICES = ['inherit', 'balanced', 'fast'] as const
const EFFORT_CHOICES = ['inherit', 'low', 'medium', 'high', 'xhigh'] as const

function withRole(current: RolesSetting | null, role: HelperRole, patch: RoleSetting): RolesSetting | null {
  const merged: RoleSetting = { ...(current?.[role] ?? {}), ...patch }
  for (const key of Object.keys(merged) as Array<keyof RoleSetting>) if (merged[key] === undefined) delete merged[key]
  // Only what differs from the role's default is stored.
  if (merged.enabled === !OPT_IN_ROLES.includes(role)) delete merged.enabled
  const next: RolesSetting = { ...(current ?? {}) }
  if (Object.keys(merged).length) next[role] = merged
  else delete next[role]
  return Object.keys(next).length ? next : null
}

async function connectorNames(): Promise<string[]> {
  const res = await fetch(`${API_ORIGIN}/api/mission-connectors`)
  if (!res?.ok) return []
  const body = await res.json() as { providers?: Array<{ connectors?: Array<{ name?: string; lock?: string }> }> }
  const names = new Set<string>()
  for (const provider of body.providers ?? []) for (const row of provider.connectors ?? []) if (row.name && row.lock !== 'specrails-duplicate') names.add(row.name)
  return [...names].sort()
}

/** Project settings ▸ Sub-agents: an advanced, collapsed block. */
export function ProjectAgentHelpersSection() {
  const { t } = useTranslation('settings')
  const { activeProjectId } = useDesktop()
  const url = activeProjectId ? `${getApiBase()}/settings` : null
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState(false)
  const [roles, setRoles] = useState<RolesSetting | null>(null)
  const [mcp, setMcp] = useState<McpSetting>({ mode: 'app' })
  const [names, setNames] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!url) return
    let cancelled = false
    setLoaded(false)
    Promise.resolve()
      .then(() => fetch(url))
      .then((res) => (res?.ok ? res.json() : null))
      .then((data: { agentRoles?: RolesSetting | null; agentMcpServers?: McpSetting } | null) => {
        if (cancelled || !data) return
        setRoles(data.agentRoles ?? null)
        setMcp(data.agentMcpServers?.mode === 'only' ? { mode: 'only', names: data.agentMcpServers.names ?? [] } : { mode: 'app' })
        // A project that already customised something opens the block.
        if (data.agentRoles || data.agentMcpServers?.mode === 'only') setOpen(true)
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [url])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    connectorNames().then((list) => { if (!cancelled) setNames(list) }).catch(() => {})
    return () => { cancelled = true }
  }, [open])

  async function save(body: Record<string, unknown>, rollback: () => void) {
    setSaving(true)
    try {
      const res = await fetch(url!, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    } catch (error) {
      rollback()
      notifyError(t('agentHelpers.saveFailed'), { detail: (error as Error).message, retry: () => void save(body, rollback) })
    } finally {
      setSaving(false)
    }
  }

  function changeRole(role: HelperRole, patch: RoleSetting) {
    const previous = roles
    const next = withRole(roles, role, patch)
    setRoles(next)
    void save({ agentRoles: next }, () => setRoles(previous))
  }

  function changeMcp(next: McpSetting) {
    const previous = mcp
    setMcp(next)
    void save({ agentMcpServers: next }, () => setMcp(previous))
  }

  if (!loaded) return <Skeleton className="h-16 rounded-lg" data-testid="section-skeleton" />
  return (
    <Card data-testid="agent-helpers-settings">
      <CardHeader>
        <button
          type="button"
          className="flex w-full items-center gap-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          data-testid="agent-helpers-toggle"
        >
          {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-accent-primary" aria-hidden />
            {t('agentHelpers.title')}
          </CardTitle>
        </button>
        <CardDescription>{t('agentHelpers.description')}</CardDescription>
      </CardHeader>
      {open && (
        <CardContent className="space-y-4">
          <div className="space-y-2" data-testid="agent-helpers-roles">
            <p className="text-label">{t('agentHelpers.rolesLabel')}</p>
            <p className="text-xs text-muted-foreground">{t('agentHelpers.rolesHint')}</p>
            {HELPER_ROLES.map((role) => {
              const setting = roles?.[role] ?? {}
              return (
                <div key={role} className="flex flex-wrap items-center gap-2" data-testid={`agent-helper-role-${role}`}>
                  <Switch
                    checked={roleEnabled(role, setting)}
                    onCheckedChange={(enabled) => changeRole(role, { enabled })}
                    disabled={saving}
                    aria-label={t('agentHelpers.enabled', { role: t(`agentHelpers.role.${role}`) })}
                  />
                  <span className="w-20 text-xs">{t(`agentHelpers.role.${role}`)}</span>
                  <Select value={setting.model ?? DEFAULT} onValueChange={(value) => changeRole(role, { model: value === DEFAULT ? undefined : value })} disabled={saving}>
                    <SelectTrigger className="h-8 w-[180px] text-xs" aria-label={t('agentHelpers.modelLabel', { role: t(`agentHelpers.role.${role}`) })} data-testid={`agent-helper-model-${role}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={DEFAULT} className="text-xs">{t('agentHelpers.model.default')}</SelectItem>
                      {MODEL_CHOICES.map((choice) => <SelectItem key={choice} value={choice} className="text-xs">{t(`agentHelpers.model.${choice}`)}</SelectItem>)}
                      {setting.model && !(MODEL_CHOICES as readonly string[]).includes(setting.model) && <SelectItem value={setting.model} className="text-xs">{setting.model}</SelectItem>}
                    </SelectContent>
                  </Select>
                  <Select value={setting.effort ?? DEFAULT} onValueChange={(value) => changeRole(role, { effort: value === DEFAULT ? undefined : value })} disabled={saving}>
                    <SelectTrigger className="h-8 w-[130px] text-xs" aria-label={t('agentHelpers.effortLabel', { role: t(`agentHelpers.role.${role}`) })} data-testid={`agent-helper-effort-${role}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={DEFAULT} className="text-xs">{t('agentHelpers.effort.default')}</SelectItem>
                      {EFFORT_CHOICES.map((choice) => <SelectItem key={choice} value={choice} className="text-xs">{choice === 'inherit' ? t('agentHelpers.effort.inherit') : t(`agent:effort.${choice}`)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {HINTED_ROLES.includes(role) && <p className="basis-full pl-11 text-xs text-muted-foreground" data-testid={`agent-helper-hint-${role}`}>{t(`agentHelpers.hint.${role}`)}</p>}
                </div>
              )
            })}
          </div>

          <div className="space-y-2 border-t border-border pt-3" data-testid="agent-helpers-mcp">
            <p className="text-label">{t('agentHelpers.mcpLabel')}</p>
            <p className="text-xs text-muted-foreground">{t('agentHelpers.mcpHint')}</p>
            <Select value={mcp.mode} onValueChange={(mode) => changeMcp(mode === 'only' ? { mode: 'only', names: [] } : { mode: 'app' })} disabled={saving}>
              <SelectTrigger className="h-8 w-[260px] text-xs" aria-label={t('agentHelpers.mcpLabel')} data-testid="agent-helpers-mcp-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="app" className="text-xs">{t('agentHelpers.mcpMode.app')}</SelectItem>
                <SelectItem value="only" className="text-xs">{t('agentHelpers.mcpMode.only')}</SelectItem>
              </SelectContent>
            </Select>
            {mcp.mode === 'only' && (
              names.length === 0
                ? <p className="text-xs text-muted-foreground">{t('agentHelpers.mcpNone')}</p>
                : (
                  <ul className="space-y-1">
                    {names.map((name) => (
                      <li key={name} className="flex items-center gap-2 text-xs">
                        <Switch
                          checked={mcp.names.includes(name)}
                          onCheckedChange={(on) => changeMcp({ mode: 'only', names: on ? [...mcp.names, name].sort() : mcp.names.filter((entry) => entry !== name) })}
                          disabled={saving}
                          aria-label={name}
                          data-testid={`agent-helpers-mcp-${name}`}
                        />
                        <span className="truncate">{name}</span>
                      </li>
                    ))}
                  </ul>
                )
            )}
          </div>
        </CardContent>
      )}
    </Card>
  )
}

/** App settings ▸ Advanced: the routing every mission's helpers start from. */
export function GlobalHelperRoutingSection() {
  const { t } = useTranslation('settings')
  const [routing, setRouting] = useState<'inherit' | 'tiered' | null>(null)
  const [preReview, setPreReview] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.resolve()
      .then(() => fetch(`${API_ORIGIN}/api/settings`))
      .then((res) => (res?.ok ? res.json() : null))
      .then((data: { roleRouting?: string; preHandOffReview?: boolean } | null) => { if (!cancelled) { setPreReview(data?.preHandOffReview === true); setRouting(data?.roleRouting === 'tiered' ? 'tiered' : 'inherit') } })
      .catch(() => { if (!cancelled) setRouting('inherit') })
    return () => { cancelled = true }
  }, [])

  async function change(next: 'inherit' | 'tiered') {
    const previous = routing
    setRouting(next)
    setSaving(true)
    try {
      const res = await fetch(`${API_ORIGIN}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roleRouting: next }) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    } catch (error) {
      setRouting(previous)
      notifyError(t('agentHelpers.saveFailed'), { detail: (error as Error).message, retry: () => void change(next) })
    } finally {
      setSaving(false)
    }
  }

  async function changePreReview(next: boolean) {
    setPreReview(next)
    setSaving(true)
    try {
      const res = await fetch(`${API_ORIGIN}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preHandOffReview: next }) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    } catch (error) {
      setPreReview(!next)
      notifyError(t('agentHelpers.saveFailed'), { detail: (error as Error).message, retry: () => void changePreReview(next) })
    } finally {
      setSaving(false)
    }
  }

  if (routing === null) return <Skeleton className="h-10 rounded-lg" />
  return (
    <div className="space-y-1.5" data-testid="helper-routing-settings">
      <p className="text-label">{t('agentHelpers.routingLabel')}</p>
      <p className="text-xs text-muted-foreground">{t('agentHelpers.routingHint')}</p>
      <Select value={routing} onValueChange={(value) => void change(value === 'tiered' ? 'tiered' : 'inherit')} disabled={saving}>
        <SelectTrigger className="h-8 w-[300px] text-xs" aria-label={t('agentHelpers.routingLabel')} data-testid="helper-routing-select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="inherit" className="text-xs">{t('agentHelpers.routing.inherit')}</SelectItem>
          <SelectItem value="tiered" className="text-xs">{t('agentHelpers.routing.tiered')}</SelectItem>
        </SelectContent>
      </Select>
      {/* The review at the end of an Intent's pre-hand-off: off until turned on (it costs a review per hand-off). */}
      <div className="flex items-start justify-between gap-3 pt-2" data-testid="pre-hand-off-review-setting">
        <div className="space-y-0.5">
          <p className="text-label">{t('agentHelpers.preReviewLabel')}</p>
          <p className="text-xs text-muted-foreground">{t('agentHelpers.preReviewHint')}</p>
        </div>
        <Switch checked={preReview} onCheckedChange={(next) => void changePreReview(next)} disabled={saving} aria-label={t('agentHelpers.preReviewLabel')} data-testid="pre-hand-off-review-switch" />
      </div>
    </div>
  )
}
