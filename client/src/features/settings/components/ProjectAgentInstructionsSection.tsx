import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { CopyPlus, FolderLock, ScrollText, ShieldCheck } from 'lucide-react'
import { getApiBase } from '../../../lib/api'
import { openAppSettings } from '../../../lib/app-settings-events'
import { notifyError } from '../../../lib/notify-error'
import { useDesktop } from '../../../hooks/useDesktop'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { Badge, type BadgeProps } from '../../../components/ui/badge'
import { Button } from '../../../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { LoadError } from '../../../components/ui/load-error'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { Skeleton } from '../../../components/ui/skeleton'
import { UserEnvironmentSummary } from '../../user-environment/components/UserEnvironmentSummary'

/** Mirror of AGENT_INSTRUCTIONS_MAX (server/modules/agent-instructions/domain.ts). */
export const PROJECT_AGENT_INSTRUCTIONS_MAX = 8000

/** `GET|PUT /api/projects/:id/agent-instructions`. */
export interface AgentInstructionsView {
  instructions: string
  updatedAt: string | null
  file: string
  max: number
  global: string
  effective: 'project' | 'app' | 'none'
}

type Mode = 'inherit' | 'own'

const EFFECTIVE_BADGE: Record<AgentInstructionsView['effective'], NonNullable<BadgeProps['variant']>> = {
  project: 'success',
  app: 'queued',
  none: 'canceled',
}

/** A partial or older response never breaks the card: missing fields read as unset. */
function toView(raw: unknown): AgentInstructionsView {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Partial<AgentInstructionsView>
  const instructions = typeof body.instructions === 'string' ? body.instructions : ''
  const global = typeof body.global === 'string' ? body.global : ''
  return {
    instructions,
    updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : null,
    file: typeof body.file === 'string' ? body.file : '',
    max: typeof body.max === 'number' && body.max > 0 ? body.max : PROJECT_AGENT_INSTRUCTIONS_MAX,
    global,
    effective: body.effective === 'project' || body.effective === 'app' || body.effective === 'none' ? body.effective : instructions ? 'project' : global ? 'app' : 'none',
  }
}

async function putInstructions(projectId: string, instructions: string): Promise<AgentInstructionsView> {
  const res = await fetch(`${getApiBase(projectId)}/agent-instructions`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ instructions }) })
  const data = await res.json().catch(() => null) as (AgentInstructionsView & { message?: string; error?: string }) | null
  if (!res.ok || !data) throw new Error(data?.message ?? data?.error ?? `HTTP ${res.status}`)
  return toView(data)
}

/**
 * Project settings ▸ Agent instructions. How the Specrails agent thinks and works
 * in THIS project (mission turns and Intent sessions). The project either uses the
 * app-wide instructions (Settings ▸ AI providers ▸ Mission agent) or its own, which replace
 * them here. Stored outside every repository (the server owns the file); the MCP
 * reads and writes the same route, and a change from it refreshes this card.
 */
export function ProjectAgentInstructionsSection() {
  const { activeProjectId } = useDesktop()
  return activeProjectId ? <ProjectInstructionsEditor key={activeProjectId} projectId={activeProjectId} /> : null
}

function ProjectInstructionsEditor({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation('settings')
  // Optional: every app surface has the shared socket, but a pane must never crash without it.
  const ws = useContext(SharedWebSocketContext)
  const ids = useId()
  const [view, setView] = useState<AgentInstructionsView | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [mode, setMode] = useState<Mode>('inherit')
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmInherit, setConfirmInherit] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const active = useRef(false)
  const savingRef = useRef(false)
  const requestVersion = useRef(0)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false; requestVersion.current++ }
  }, [])

  const saved = view?.instructions ?? ''
  const dirty = mode === 'own' ? draft.trim() !== saved : saved !== ''
  const dirtyRef = useRef(dirty)
  useEffect(() => { dirtyRef.current = dirty }, [dirty])

  const apply = useCallback((next: AgentInstructionsView) => {
    setView(next)
    setMode(next.instructions ? 'own' : 'inherit')
    setDraft(next.instructions)
  }, [])

  const load = useCallback(async () => {
    const version = ++requestVersion.current
    try {
      const res = await fetch(`${getApiBase(projectId)}/agent-instructions`)
      const data = res.ok ? toView(await res.json()) : null
      if (active.current && version === requestVersion.current && !dirtyRef.current && data) apply(data)
    } catch { /* the card keeps its last state for this project */ } finally {
      if (active.current && version === requestVersion.current) setLoaded(true)
    }
  }, [apply, projectId])

  useEffect(() => { void load() }, [load])

  // A change made elsewhere (the MCP, another window) refreshes the card unless the person is editing.
  useEffect(() => {
    if (!ws) return
    const { registerHandler, unregisterHandler } = ws
    const id = 'project-agent-instructions'
    registerHandler(id, (msg) => {
      const m = msg as { type?: string; projectId?: string } | null
      if (m?.type !== 'project.agent_instructions_changed' || m.projectId !== projectId || !active.current) return
      if (!dirtyRef.current && !savingRef.current) void load()
    })
    return () => unregisterHandler(id)
  }, [ws, load, projectId])

  const max = view?.max ?? PROJECT_AGENT_INSTRUCTIONS_MAX
  const count = draft.replace(/\r\n?/g, '\n').trim().length
  const tooLong = mode === 'own' && count > max
  const ownEmpty = mode === 'own' && count === 0
  const global = view?.global ?? ''

  async function commit(text: string) {
    if (!active.current || savingRef.current) return
    const version = ++requestVersion.current
    savingRef.current = true
    setSaving(true)
    try {
      const next = await putInstructions(projectId, text)
      if (!active.current) return
      apply(next)
      toast.success(next.instructions ? t('projectAgentInstructions.savedOwn') : t('projectAgentInstructions.savedInherit'))
    } catch (err) {
      if (active.current) {
        notifyError(t('projectAgentInstructions.saveFailed'), {
          detail: (err as Error).message,
          retry: () => { if (version === requestVersion.current) void commit(text) },
        })
      }
    } finally {
      savingRef.current = false
      if (active.current) setSaving(false)
    }
  }

  function save() {
    if (!view || !dirty || saving || tooLong) return
    if (mode === 'inherit' || ownEmpty) { setConfirmInherit(true); return }
    void commit(draft)
  }

  function chooseMode(next: Mode) {
    setMode(next)
    if (next === 'own') requestAnimationFrame(() => textareaRef.current?.focus())
  }

  if (!loaded) return <Skeleton className="h-72 rounded-lg" data-testid="section-skeleton" />
  const effective = view?.effective ?? 'none'
  const updated = view?.updatedAt ? new Date(view.updatedAt).toLocaleString(i18n.language) : null

  return (
    <Card data-testid="project-agent-instructions">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ScrollText className="h-4 w-4 text-accent-primary" aria-hidden />
          {t('projectAgentInstructions.title')}
        </CardTitle>
        <CardDescription>{t('projectAgentInstructions.description')}</CardDescription>
        <UserEnvironmentSummary projectId={projectId} />
      </CardHeader>
      {!view ? (
        <CardContent>
          <LoadError message={t('page.loadFailed')} onRetry={() => { setLoaded(false); void load() }} />
        </CardContent>
      ) : <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-label">{t('projectAgentInstructions.effective.label')}</span>
            <Badge variant={EFFECTIVE_BADGE[effective]} data-testid="project-agent-instructions-effective">
              {t(`projectAgentInstructions.effective.${effective}`)}
            </Badge>
          </div>
          <SegmentedControl<Mode>
            value={mode}
            onChange={chooseMode}
            label={t('projectAgentInstructions.mode.label')}
            options={[
              { value: 'inherit', label: t('projectAgentInstructions.mode.inherit'), testId: 'project-agent-instructions-mode-inherit' },
              { value: 'own', label: t('projectAgentInstructions.mode.own'), testId: 'project-agent-instructions-mode-own' },
            ]}
          />
        </div>

        {mode === 'inherit' ? (
          <div className="space-y-2 rounded-md border border-dashed border-border bg-muted/30 p-3" data-testid="project-agent-instructions-inherited">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {global ? t('projectAgentInstructions.inherit.hint', { section: t('desktop.nav.specrailsAgents'), card: t('missionAgent.title') }) : t('projectAgentInstructions.inherit.none')}
              </p>
              <Button variant="ghost" size="sm" onClick={() => openAppSettings('specrailsAgents', 'missionAgent')}>
                {global ? t('projectAgentInstructions.inherit.editGlobal') : t('projectAgentInstructions.inherit.writeGlobal')}
              </Button>
            </div>
            {global && (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-sans text-sm text-muted-foreground">{global}</pre>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-end justify-between gap-2">
              <label htmlFor={`${ids}-text`} className="text-label">{t('projectAgentInstructions.own.label')}</label>
              {global && draft.trim() === '' && (
                <Button variant="ghost" size="sm" onClick={() => { setDraft(global); textareaRef.current?.focus() }} data-testid="project-agent-instructions-start-from-global">
                  <CopyPlus className="h-3.5 w-3.5" aria-hidden />
                  {t('projectAgentInstructions.own.startFromGlobal')}
                </Button>
              )}
            </div>
            <p id={`${ids}-hint`} className="text-xs text-muted-foreground">{t('projectAgentInstructions.own.hint')}</p>
            <textarea
              ref={textareaRef}
              id={`${ids}-text`}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 's') { event.preventDefault(); save() } }}
              placeholder={t('projectAgentInstructions.own.placeholder')}
              aria-describedby={`${ids}-hint ${ids}-count`}
              aria-invalid={tooLong || undefined}
              rows={9}
              disabled={saving}
              className="min-h-40 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
              data-testid="project-agent-instructions-text"
            />
            <p id={`${ids}-count`} className={tooLong ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} aria-live="polite">
              {ownEmpty ? t('projectAgentInstructions.own.empty') : t('projectAgentInstructions.own.count', { count, max: max.toLocaleString(i18n.language) })}
            </p>
          </div>
        )}

        <ul className="space-y-1.5 text-xs text-muted-foreground">
          <li className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{t('projectAgentInstructions.scope')}</span>
          </li>
          {view?.file && (
            <li className="flex items-start gap-2">
              <FolderLock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="min-w-0">
                {t('projectAgentInstructions.storage')}{' '}
                <code className="break-all font-mono text-xs text-foreground" data-testid="project-agent-instructions-file">{view.file}</code>
                {updated && <> · {t('projectAgentInstructions.updated', { when: updated })}</>}
              </span>
            </li>
          )}
        </ul>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" disabled={!dirty || saving} onClick={() => view && apply(view)}>
            {t('projectAgentInstructions.discard')}
          </Button>
          <Button size="sm" disabled={!view || !dirty || tooLong || saving} onClick={save} data-testid="project-agent-instructions-save">
            {saving ? t('projectAgentInstructions.saving') : t('projectAgentInstructions.save')}
          </Button>
        </div>
      </CardContent>}

      <ConfirmDialog
        open={confirmInherit}
        onOpenChange={setConfirmInherit}
        title={t('projectAgentInstructions.confirmInherit.title')}
        description={global ? t('projectAgentInstructions.confirmInherit.descriptionGlobal') : t('projectAgentInstructions.confirmInherit.descriptionNone')}
        confirmLabel={t('projectAgentInstructions.confirmInherit.confirm')}
        busy={saving}
        onConfirm={async () => { await commit(''); if (active.current) setConfirmInherit(false) }}
      />
    </Card>
  )
}
