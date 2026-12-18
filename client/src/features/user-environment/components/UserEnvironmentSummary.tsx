import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { Switch } from '../../../components/ui/switch'
import { cn } from '../../../lib/utils'
import { notifyError } from '../../../lib/notify-error'
import {
  SCOPE_KINDS, fetchUserEnvironment, hasSetup, saveCarry,
  type ProviderEnvironment, type ScopeInventory, type UserEnvironment,
} from '../lib/user-environment-api'

/** Names shown per kind before "+N more". */
const NAMES_SHOWN = 8

const INSTRUCTIONS_FILE: Record<string, string> = { 'claude-code': 'CLAUDE.md', codex: 'AGENTS.md' }

/**
 * One discreet line: the person's own Claude Code / Codex setup that Specrails
 * sessions use ("Using your Claude Code setup: 4 MCP servers, 12 skills,
 * 3 hooks · your Codex setup: …"), expandable for names, how each provider
 * gets it, what Specrails sets on purpose instead, and the one switch.
 * Renders nothing until something is found (and on any read failure).
 */
export function UserEnvironmentSummary({ projectId = null, className }: { projectId?: string | null; className?: string }) {
  const { t } = useTranslation('settings')
  const detailsId = useId()
  const [env, setEnv] = useState<UserEnvironment | null>(null)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetchUserEnvironment(projectId, controller.signal).then(setEnv).catch(() => { /* discreet: no line */ })
    return () => controller.abort()
  }, [projectId])

  if (!env) return null
  const shown = env.providers.filter((provider) => provider.detected && hasSetup(provider.user))
  if (shown.length === 0) return null

  const items = (provider: ProviderEnvironment, scope: ScopeInventory) => [
    ...(scope.instructions ? [INSTRUCTIONS_FILE[provider.format] ?? t('userEnvironment.kinds.instructions')] : []),
    ...SCOPE_KINDS.filter((kind) => scope[kind].count > 0).map((kind) => t(`userEnvironment.count.${kind}`, { count: scope[kind].count })),
    ...(scope.hooks.count > 0 ? [t('userEnvironment.count.hooks', { count: scope.hooks.count })] : []),
  ].join(', ')
  const used = shown.filter((provider) => provider.sessions !== 'off')
  const line = [
    ...(used.length ? [t('userEnvironment.line', { parts: used.map((provider) => t('userEnvironment.provider', { provider: provider.displayName, items: items(provider, provider.user) })).join(' · ') })] : []),
    ...shown.filter((provider) => provider.sessions === 'off').map((provider) => t('userEnvironment.notCarried', { provider: provider.displayName })),
  ].join(' · ')
  const switchable = shown.some((provider) => provider.sessions !== 'native')

  async function toggleCarry(next: boolean) {
    setSaving(true)
    try {
      setEnv(await saveCarry(next))
      // The switch answers with the app-wide view; keep this project's own scope.
      if (projectId) setEnv(await fetchUserEnvironment(projectId))
    } catch (error) {
      notifyError(t('userEnvironment.saveFailed'), { detail: error instanceof Error ? error.message : String(error) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={cn('text-caption text-muted-foreground', className)} data-testid="user-environment-summary">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span data-testid="user-environment-line">{line}</span>
        <button
          type="button"
          className="inline-flex items-center gap-0.5 rounded-sm text-accent-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen((value) => !value)}
          data-testid="user-environment-toggle"
        >
          {open ? t('userEnvironment.hide') : t('userEnvironment.details')}
          <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </p>
      {open && (
        <div id={detailsId} className="mt-2 space-y-3 rounded-md border border-border bg-muted/30 p-3 text-left" data-testid="user-environment-details">
          {shown.map((provider) => (
            <section key={provider.provider} className="space-y-1" data-testid={`user-environment-${provider.provider}`}>
              <h4 className="text-label text-foreground">
                {provider.displayName} <span className="font-mono text-muted-foreground">{provider.home}</span>
              </h4>
              <p>{t(`userEnvironment.sessions.${provider.sessions}`)}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                {SCOPE_KINDS.filter((kind) => provider.user[kind].count > 0).map((kind) => {
                  const { count, names } = provider.user[kind]
                  const more = count - Math.min(names.length, NAMES_SHOWN)
                  return (
                    <div key={kind} className="contents">
                      <dt>{t(`userEnvironment.kinds.${kind}`)}</dt>
                      <dd className="break-words text-foreground">
                        {names.slice(0, NAMES_SHOWN).join(', ')}{more > 0 ? ` ${t('userEnvironment.more', { count: more })}` : ''}
                      </dd>
                    </div>
                  )
                })}
                {provider.user.hooks.count > 0 && (
                  <div className="contents">
                    <dt>{t('userEnvironment.kinds.hooks')}</dt>
                    <dd className="break-words text-foreground">{provider.user.hooks.events.join(', ')}</dd>
                  </div>
                )}
              </dl>
              {provider.project && hasSetup(provider.project) && (
                <p data-testid={`user-environment-${provider.provider}-project`}>{t('userEnvironment.project', { items: items(provider, provider.project) })}</p>
              )}
              {provider.conflicts.length > 0 && (
                <div className="pt-1">
                  <p className="text-label">{t('userEnvironment.conflictsTitle')}</p>
                  <ul className="list-disc space-y-0.5 pl-4" data-testid={`user-environment-${provider.provider}-conflicts`}>
                    {provider.conflicts.map((conflict) => (
                      <li key={conflict.code}>{t(`userEnvironment.conflict.${conflict.code}`, { yours: conflict.yours ?? '', defaultValue: conflict.code })}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          ))}
          {switchable && (
            <div className="space-y-0.5 border-t border-border pt-2">
              <label className="flex items-center gap-2 text-foreground">
                <Switch checked={env.carry} disabled={saving} onCheckedChange={(next) => void toggleCarry(next)} data-testid="user-environment-carry" />
                {t('userEnvironment.carryLabel')}
              </label>
              <p>{t('userEnvironment.carryHint')}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
