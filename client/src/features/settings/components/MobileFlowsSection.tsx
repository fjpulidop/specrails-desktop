import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { GitBranch, ShieldCheck, Workflow } from 'lucide-react'
import { API_ORIGIN } from '../../../lib/origin'
import { notifyError } from '../../../lib/notify-error'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { Skeleton } from '../../../components/ui/skeleton'
import { Switch } from '../../../components/ui/switch'

/**
 * "App flows outside Explore" (app-wide, off by default, `PUT /api/settings { mobileFlowsOutsideIntent }`).
 * Inside an Intent the mission agent always keeps app flows (Tapflow) in its worktree, delivered with it.
 * Outside one, a flow would land uncommitted on the project's checked-out branch: only when this is on.
 * Server: server/modules/tapflow/adapters/flows-service.ts.
 */
export function MobileFlowsSection() {
  const { t } = useTranslation('settings')
  const [enabled, setEnabledState] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetch(`${API_ORIGIN}/api/settings`)
      .then((res) => (res.ok ? res.json() as Promise<{ mobileFlowsOutsideIntent?: boolean }> : null))
      .then((data) => { if (!cancelled && data) setEnabledState(data.mobileFlowsOutsideIntent === true) })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [])
  async function setEnabled(next: boolean) {
    setSaving(true)
    setEnabledState(next)
    try {
      const res = await fetch(`${API_ORIGIN}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mobileFlowsOutsideIntent: next }) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      toast.success(next ? t('mobileFlows.enabled') : t('mobileFlows.disabled'))
    } catch (err) {
      setEnabledState(!next)
      notifyError(t('mobileFlows.saveFailed'), { detail: (err as Error).message, retry: () => void setEnabled(next) })
    } finally {
      setSaving(false)
    }
  }
  if (!loaded) return <Skeleton className="h-32 rounded-lg" data-testid="section-skeleton" />
  const label = t('mobileFlows.toggleLabel')
  return (
    <Card data-testid="mobile-flows-settings">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Workflow className="h-4 w-4 text-accent-primary" aria-hidden />
          {t('mobileFlows.title')}
        </CardTitle>
        <CardDescription>{t('mobileFlows.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-label">{label}</p>
            <p className="text-xs text-muted-foreground">{enabled ? t('mobileFlows.stateOn') : t('mobileFlows.stateOff')}</p>
          </div>
          <Switch checked={enabled} onCheckedChange={(next) => void setEnabled(next)} aria-label={label} disabled={saving} />
        </div>
        <ul className="space-y-2 rounded-lg border border-border/40 bg-muted/20 p-3 text-xs leading-relaxed text-muted-foreground">
          <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t('mobileFlows.explainIntent')}</li>
          <li className="flex gap-2"><GitBranch className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t('mobileFlows.explainOutside')}</li>
        </ul>
      </CardContent>
    </Card>
  )
}
