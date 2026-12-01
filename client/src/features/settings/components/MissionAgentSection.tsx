import { useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Bot, FolderGit2, Globe } from 'lucide-react'
import { API_ORIGIN } from '../../../lib/origin'
import { notifyError } from '../../../lib/notify-error'
import { Button } from '../../../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { Input } from '../../../components/ui/input'
import { Skeleton } from '../../../components/ui/skeleton'
import { Switch } from '../../../components/ui/switch'

/** Mirror of MISSION_AGENT_INSTRUCTIONS_MAX (server/desktop-db.ts). */
export const MISSION_AGENT_INSTRUCTIONS_MAX = 8000

interface MissionAgentSettings {
  missionAgentInstructions?: string
  agentPublicGithubRepos?: boolean
  agentCloneRoot?: string
  agentCloneRootDefault?: string
}

async function putSettings(body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${API_ORIGIN}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) {
    const data = await res.json().catch(() => null) as { error?: string } | null
    throw new Error(data?.error ?? `HTTP ${res.status}`)
  }
}

/**
 * "Mission agent" (app-wide, `PUT /api/settings`):
 * - the person's own instructions, appended after the operator core on every mission turn;
 * - whether agents may find and clone public GitHub repositories of other owners (off by default,
 *   enforced by the server on every agent clone: server/modules/repository-access);
 * - the folder agent-proposed clones go to.
 */
export function MissionAgentSection() {
  const { t } = useTranslation('settings')
  const ids = useId()
  const [loaded, setLoaded] = useState(false)
  const [saved, setSaved] = useState({ instructions: '', cloneRoot: '' })
  const [instructions, setInstructions] = useState('')
  const [cloneRoot, setCloneRoot] = useState('')
  const [cloneRootDefault, setCloneRootDefault] = useState('')
  const [publicRepos, setPublicRepos] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch(`${API_ORIGIN}/api/settings`)
      .then((res) => (res.ok ? res.json() as Promise<MissionAgentSettings> : null))
      .then((data) => {
        if (cancelled || !data) return
        const root = data.agentCloneRoot && data.agentCloneRoot !== data.agentCloneRootDefault ? data.agentCloneRoot : ''
        setSaved({ instructions: data.missionAgentInstructions ?? '', cloneRoot: root })
        setInstructions(data.missionAgentInstructions ?? '')
        setCloneRoot(root)
        setCloneRootDefault(data.agentCloneRootDefault ?? '')
        setPublicRepos(data.agentPublicGithubRepos === true)
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [])

  const dirty = instructions.trim() !== saved.instructions.trim() || cloneRoot.trim() !== saved.cloneRoot.trim()
  const tooLong = instructions.trim().length > MISSION_AGENT_INSTRUCTIONS_MAX

  async function save() {
    if (!dirty || tooLong || saving) return
    setSaving(true)
    try {
      await putSettings({ missionAgentInstructions: instructions, agentCloneRoot: cloneRoot })
      setSaved({ instructions: instructions.trim(), cloneRoot: cloneRoot.trim() })
      setInstructions(instructions.trim())
      setCloneRoot(cloneRoot.trim())
      toast.success(t('missionAgent.saved'))
    } catch (err) {
      notifyError(t('missionAgent.saveFailed'), { detail: (err as Error).message, retry: () => void save() })
    } finally {
      setSaving(false)
    }
  }

  async function togglePublicRepos(next: boolean) {
    setPublicRepos(next)
    try {
      await putSettings({ agentPublicGithubRepos: next })
      toast.success(next ? t('missionAgent.publicRepos.enabled') : t('missionAgent.publicRepos.disabled'))
    } catch (err) {
      setPublicRepos(!next)
      notifyError(t('missionAgent.saveFailed'), { detail: (err as Error).message, retry: () => void togglePublicRepos(next) })
    }
  }

  if (!loaded) return <Skeleton className="h-64 rounded-lg" data-testid="section-skeleton" />
  const count = instructions.trim().length
  const publicLabel = t('missionAgent.publicRepos.label')
  return (
    <Card data-testid="mission-agent-settings">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-accent-primary" aria-hidden />
          {t('missionAgent.title')}
        </CardTitle>
        <CardDescription>{t('missionAgent.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-1.5">
          <label htmlFor={`${ids}-instructions`} className="text-label">{t('missionAgent.instructions.label')}</label>
          <p id={`${ids}-instructions-hint`} className="text-xs text-muted-foreground">{t('missionAgent.instructions.hint')}</p>
          <textarea
            id={`${ids}-instructions`}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder={t('missionAgent.instructions.placeholder')}
            aria-describedby={`${ids}-instructions-hint ${ids}-instructions-count`}
            aria-invalid={tooLong || undefined}
            rows={7}
            disabled={saving}
            className="min-h-32 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
            data-testid="mission-agent-instructions"
          />
          <p id={`${ids}-instructions-count`} className={tooLong ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} aria-live="polite">
            {t('missionAgent.instructions.count', { count, max: MISSION_AGENT_INSTRUCTIONS_MAX.toLocaleString() })}
          </p>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="flex items-center gap-1.5 text-label"><Globe className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />{publicLabel}</p>
            <p className="text-xs text-muted-foreground">{publicRepos ? t('missionAgent.publicRepos.stateOn') : t('missionAgent.publicRepos.stateOff')}</p>
          </div>
          <Switch checked={publicRepos} onCheckedChange={(next) => void togglePublicRepos(next)} aria-label={publicLabel} data-testid="mission-agent-public-repos" />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`${ids}-clone-root`} className="flex items-center gap-1.5 text-label"><FolderGit2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />{t('missionAgent.cloneRoot.label')}</label>
          <Input
            id={`${ids}-clone-root`}
            value={cloneRoot}
            onChange={(event) => setCloneRoot(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void save() }}
            placeholder={cloneRootDefault}
            disabled={saving}
            aria-describedby={`${ids}-clone-root-hint`}
            data-testid="mission-agent-clone-root"
          />
          <p id={`${ids}-clone-root-hint`} className="text-xs text-muted-foreground">{t('missionAgent.cloneRoot.hint')}</p>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" disabled={!dirty || saving} onClick={() => { setInstructions(saved.instructions); setCloneRoot(saved.cloneRoot) }}>
            {t('missionAgent.discard')}
          </Button>
          <Button size="sm" disabled={!dirty || tooLong || saving} onClick={() => void save()} data-testid="mission-agent-save">
            {saving ? t('missionAgent.saving') : t('missionAgent.save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
