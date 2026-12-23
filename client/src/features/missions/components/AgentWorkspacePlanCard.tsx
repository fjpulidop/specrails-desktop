// ─── Workspace plan card (```workspace-plan) ─────────────────────────────────
// The agent proposes the project and repositories some work needs. The card
// asks the server what approving would do with each repository (reuse it,
// clone it where, or why it is blocked), lets the person untick repositories,
// edit clone destinations and the new project's name, then sets it all up in
// one approval. Afterwards it pins the mission to the project and tells the
// agent what was set up, so the conversation simply continues.
// The decision persists on the message (kind `workspace-plan`).

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { AlertTriangle, CheckCircle2, FolderGit2, FolderOpen, GitBranch, Loader2, Lock, XCircle } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { intentFor, recordLocalIntent, useLocalIntents } from '../lib/message-intents'
import type { MissionFenceCardProps } from '../context/MissionExtensionsContext'
import { useAgentChat } from '../context/AgentChatContext'
import { patchAgentConversation, patchAgentMessageIntent, type AgentMessageIntent } from '../lib/agent-api'
import {
  applyWorkspacePlan,
  looksLikeWorkspacePlan,
  newCloneId,
  previewWorkspacePlan,
  WorkspacePlanRequestError,
  type WorkspaceApplied,
  type WorkspaceChoices,
  type WorkspacePreview,
  type WorkspacePreviewRepository,
} from '../lib/workspace-plan'

type Phase = 'loading' | 'ready' | 'applying'

export function AgentWorkspacePlanCard({ payload, index, messageId, conversationId, projectId, intents, isStreaming, elsewhere, onSend }: MissionFenceCardProps) {
  const { t } = useTranslation('agent')
  const local = useLocalIntents()
  const decided = messageId ? intentFor(local, messageId, intents, index, 'workspace-plan') : null
  if (!looksLikeWorkspacePlan(payload)) {
    return <p className="my-1 rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-xs text-muted-foreground" data-testid="workspace-plan-unreadable">{t('workspacePlan.unreadable')}</p>
  }
  if (decided) return <WorkspacePlanStub intent={decided} />
  if (elsewhere) return <p className="my-1 text-xs text-muted-foreground" data-testid="workspace-plan-elsewhere">{t('workspacePlan.elsewhere')}</p>
  if (!messageId || !conversationId) return null
  return <WorkspacePlanBody messageId={messageId} conversationId={conversationId} projectId={projectId} index={index} isStreaming={isStreaming} onSend={onSend} />
}

function WorkspacePlanStub({ intent }: { intent: AgentMessageIntent }) {
  const { t } = useTranslation('agent')
  if (intent.status === 'dismissed') {
    return <p className="my-1 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="workspace-plan-dismissed"><XCircle className="h-3.5 w-3.5" aria-hidden />{t('workspacePlan.dismissed')}</p>
  }
  const config = (intent.config ?? {}) as { projectName?: string; created?: boolean; repositories?: Array<{ name?: string }> }
  const names = (config.repositories ?? []).map((repository) => repository.name).filter(Boolean).join(', ')
  return (
    <p className="my-1 flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="workspace-plan-ready">
      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-success" aria-hidden />
      <span>{t(config.created ? 'workspacePlan.readyCreated' : 'workspacePlan.readyExtended', { project: config.projectName ?? '', repositories: names })}</span>
    </p>
  )
}

interface BodyProps {
  messageId: string
  conversationId: string
  projectId: string | null
  index: number
  isStreaming: boolean
  onSend?: (text: string) => void
}

function WorkspacePlanBody({ messageId, conversationId, projectId, index, isStreaming, onSend }: BodyProps) {
  const { t } = useTranslation('agent')
  const ids = useId()
  const { active, setPinnedProject } = useAgentChat()
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const [phase, setPhase] = useState<Phase>('loading')
  const [reason, setReason] = useState<string | null>(null)
  const [preview, setPreview] = useState<WorkspacePreview | null>(null)
  // `apply` errors stay until the next approval; a fresh preview clears only its own.
  const [error, setError] = useState<{ code: string; message: string; source: 'preview' | 'apply' } | null>(null)
  const [include, setInclude] = useState<number[] | null>(null)
  const [destinations, setDestinations] = useState<Record<string, string>>({})
  const [projectName, setProjectName] = useState<string | null>(null)
  const [progress, setProgress] = useState<Record<string, number>>({})
  const cloneIds = useRef<Record<string, string>>({})
  const request = useRef(0)

  const choices = useCallback((): WorkspaceChoices | undefined => {
    if (include === null) return undefined
    return { include, destinations, ...(projectName !== null ? { projectName } : {}) }
  }, [include, destinations, projectName])

  const refresh = useCallback(async (next?: WorkspaceChoices) => {
    const ticket = ++request.current
    try {
      const data = await previewWorkspacePlan(conversationId, messageId, index, next)
      if (ticket !== request.current) return
      setReason(data.reason)
      setPreview(data.preview)
      setError((current) => (current?.source === 'preview' ? null : current))
      if (include === null) setInclude(data.preview.repositories.filter((repository) => repository.selected).map((repository) => repository.index))
      setPhase('ready')
    } catch (err) {
      if (ticket !== request.current) return
      setError(err instanceof WorkspacePlanRequestError ? { code: err.code, message: err.message, source: 'preview' } : { code: 'request_failed', message: (err as Error).message, source: 'preview' })
      setPhase('ready')
    }
  }, [conversationId, messageId, index, include])

  useEffect(() => { void refresh() // first preview only; later ones follow the person's choices
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, messageId, index])

  // Clone progress frames for this card's clones (phase and percent only).
  useEffect(() => {
    const key = `workspace-plan:${messageId}:${index}`
    registerHandler(key, (raw: unknown) => {
      const msg = raw as { type?: string; cloneId?: string; percent?: number; phase?: string }
      if (msg.type !== 'repository.clone_progress' || !msg.cloneId) return
      const entry = Object.entries(cloneIds.current).find(([, id]) => id === msg.cloneId)
      if (!entry || typeof msg.percent !== 'number') return
      const weight = msg.phase === 'receiving' ? 0.7 : msg.phase === 'resolving' ? 0.2 : msg.phase === 'checkout' ? 0.1 : 0
      const base = msg.phase === 'resolving' ? 70 : msg.phase === 'checkout' ? 90 : 0
      setProgress((current) => ({ ...current, [entry[0]]: Math.min(99, Math.round(base + msg.percent! * weight)) }))
    })
    return () => unregisterHandler(key)
  }, [registerHandler, unregisterHandler, messageId, index])

  const selected = useMemo(() => new Set(include ?? []), [include])
  const toggle = (repositoryIndex: number) => {
    const next = selected.has(repositoryIndex) ? [...selected].filter((i) => i !== repositoryIndex) : [...selected, repositoryIndex].sort((a, b) => a - b)
    setInclude(next)
    void refresh({ include: next, destinations, ...(projectName !== null ? { projectName } : {}) })
  }

  async function approve() {
    const current = choices()
    if (!preview || !current || phase !== 'ready') return
    setPhase('applying')
    setError(null)
    cloneIds.current = {}
    for (const repository of preview.repositories) {
      if (selected.has(repository.index) && repository.action.kind === 'clone') cloneIds.current[String(repository.index)] = newCloneId()
    }
    setProgress({})
    let applied: WorkspaceApplied
    try {
      applied = await applyWorkspacePlan(conversationId, messageId, index, current, cloneIds.current)
    } catch (err) {
      setError(err instanceof WorkspacePlanRequestError ? { code: err.code, message: err.message, source: 'apply' } : { code: 'request_failed', message: (err as Error).message, source: 'apply' })
      setPhase('ready')
      // Clones that finished are reused on retry: the preview now says so.
      void refresh(current)
      return
    }
    recordLocalIntent(messageId, {
      kind: 'workspace-plan', proposalIndex: index, status: 'accepted', at: new Date().toISOString(),
      config: { projectId: applied.projectId, projectName: applied.projectName, created: applied.created, specId: applied.specId, repositories: applied.repositories },
    })
    // The mission now works in this project (an explicit pin: the person approved it).
    if (projectId !== applied.projectId) {
      if (active?.id === conversationId) await setPinnedProject(applied.projectId)
      else await patchAgentConversation(conversationId, { pinnedProjectId: applied.projectId }).catch(() => null)
    }
    const repositories = applied.repositories.map((repository) => t('workspacePlan.replyRepository', { name: repository.name, id: repository.repositoryId, path: repository.path })).join('; ')
    onSend?.(t(applied.created ? 'workspacePlan.replyCreated' : 'workspacePlan.replyExtended', { project: applied.projectName, projectId: applied.projectId, repositories })
      + (applied.specId ? ` ${t('workspacePlan.replySpec', { id: applied.specId })}` : ''))
  }

  async function dismiss() {
    if (phase === 'applying') return
    const intent = { kind: 'workspace-plan' as const, proposalIndex: index, status: 'dismissed' as const }
    const res = await patchAgentMessageIntent(conversationId, messageId, intent).catch(() => null)
    recordLocalIntent(messageId, res && res.ok ? res.intent : { ...intent, at: new Date().toISOString() })
  }

  const busy = phase !== 'ready'
  const labelId = `${ids}-label`
  const chosen = preview?.repositories.filter((repository) => selected.has(repository.index)) ?? []
  const canApply = !!preview?.canApply && !busy && !isStreaming && chosen.length > 0

  return (
    <div role="group" aria-labelledby={labelId} aria-busy={busy || undefined} data-testid="workspace-plan-card" className="my-1 overflow-hidden rounded-xl border border-border/60 bg-card/80 shadow-1">
      <div className="flex items-center gap-2 border-b border-border/40 bg-surface/40 px-3.5 py-2">
        <FolderGit2 className="h-3.5 w-3.5 text-accent-primary" aria-hidden />
        <span id={labelId} className="text-strong text-foreground">{t('workspacePlan.heading')}</span>
      </div>
      <div className="space-y-3 px-3.5 py-3">
        {reason && <p className="text-sm text-foreground">{reason}</p>}
        {phase === 'loading' && !preview && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{t('workspacePlan.checking')}</p>
        )}
        {preview && (
          <>
            {preview.project.mode === 'create' ? (
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">{t('workspacePlan.newProject')}</span>
                <Input
                  value={projectName ?? preview.project.name}
                  disabled={busy}
                  maxLength={80}
                  onChange={(event) => setProjectName(event.target.value)}
                  data-testid="workspace-plan-project-name"
                />
              </label>
            ) : (
              <p className="text-xs text-muted-foreground" data-testid="workspace-plan-extend">
                {t('workspacePlan.extendProject', { project: preview.project.name ?? preview.project.projectId })}
                {preview.specId ? ` · ${t('workspacePlan.forSpec', { id: preview.specId })}` : ''}
              </p>
            )}
            <ul className="space-y-2" aria-label={t('workspacePlan.repositories')}>
              {preview.repositories.map((repository) => (
                <WorkspaceRepositoryRow
                  key={repository.index}
                  repository={repository}
                  checked={selected.has(repository.index)}
                  disabled={busy}
                  progress={progress[String(repository.index)]}
                  applying={phase === 'applying'}
                  destination={destinations[String(repository.index)]}
                  onToggle={() => toggle(repository.index)}
                  onDestination={(value) => setDestinations((current) => ({ ...current, [String(repository.index)]: value }))}
                  onDestinationCommit={() => { const next = choices(); if (next) void refresh(next) }}
                />
              ))}
            </ul>
          </>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive" data-testid="workspace-plan-error">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{errorText(t, error)}</span>
          </p>
        )}
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 text-xs text-muted-foreground">
            {phase === 'applying' ? t('workspacePlan.applying') : isStreaming ? t('workspacePlan.waitForReply') : null}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button type="button" variant="ghost" size="sm" data-agent-interactive disabled={busy} onClick={() => void dismiss()} data-testid="workspace-plan-dismiss">
              {t('workspacePlan.notNow')}
            </Button>
            <Button type="button" size="sm" data-agent-interactive disabled={!canApply} onClick={() => void approve()} data-testid="workspace-plan-approve">
              {phase === 'applying' && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
              {preview?.project.mode === 'extend' ? t('workspacePlan.approveExtend') : t('workspacePlan.approveCreate')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** A known failure in the person's language (`<repository>: <detail>` names the repository), else the server's words. */
function errorText(t: TFunction, error: { code: string; message: string }): string {
  const split = /^([A-Za-z0-9._-]{1,100}): /.exec(error.message)
  return t(`workspacePlan.errors.${error.code}`, { name: split?.[1] ?? '', defaultValue: error.message })
}

interface RowProps {
  repository: WorkspacePreviewRepository
  checked: boolean
  disabled: boolean
  applying: boolean
  progress: number | undefined
  destination: string | undefined
  onToggle: () => void
  onDestination: (value: string) => void
  onDestinationCommit: () => void
}

function WorkspaceRepositoryRow({ repository, checked, disabled, applying, progress, destination, onToggle, onDestination, onDestinationCommit }: RowProps) {
  const { t } = useTranslation('agent')
  const ids = useId()
  const { action } = repository
  const blocked = action.kind === 'blocked'
  return (
    <li className={cn('rounded-lg border border-border/50 bg-surface/30 px-2.5 py-2', !checked && 'opacity-60')} data-testid="workspace-plan-repository">
      <div className="flex items-start gap-2">
        <input
          id={`${ids}-check`}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--color-accent-primary)]"
          aria-describedby={`${ids}-action`}
        />
        <div className="min-w-0 flex-1 space-y-0.5">
          <label htmlFor={`${ids}-check`} className="block truncate text-sm font-medium text-foreground">{repository.name}</label>
          {repository.create
            ? <p className="text-xs text-muted-foreground">{t('workspacePlan.newRepository')}</p>
            : <p className="truncate font-mono text-xs text-muted-foreground" title={repository.url ?? repository.path ?? ''}>{repository.url ?? repository.path}</p>}
          {repository.why && <p className="text-xs text-muted-foreground">{repository.why}</p>}
          <div id={`${ids}-action`} className={cn('flex items-center gap-1.5 pt-0.5 text-xs', blocked ? 'text-destructive' : 'text-muted-foreground')}>
            {blocked ? <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden /> : action.kind === 'clone' || action.kind === 'new_repository' ? <GitBranch className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            <span className="min-w-0">
              {action.kind === 'blocked'
                ? t(`workspacePlan.blocked.${action.reason}`, { defaultValue: action.message })
                : action.kind === 'clone'
                  ? (applying && checked ? t('workspacePlan.cloning', { percent: progress ?? 0 }) : t('workspacePlan.action.clone'))
                  : action.kind === 'new_repository'
                    ? (applying && checked ? t('workspacePlan.creating') : t('workspacePlan.action.new_repository'))
                    : t(`workspacePlan.action.${action.kind}`, { path: 'path' in action ? action.path : '' })}
            </span>
          </div>
          {action.kind === 'clone' || action.kind === 'new_repository' || (action.kind === 'blocked' && (repository.url || repository.create)) ? (
            <Input
              value={destination ?? repository.destination ?? ''}
              disabled={disabled || !checked}
              aria-label={t('workspacePlan.destination', { name: repository.name })}
              onChange={(event) => onDestination(event.target.value)}
              onBlur={onDestinationCommit}
              onKeyDown={(event) => { if (event.key === 'Enter') onDestinationCommit() }}
              className="mt-1 h-7 font-mono text-xs"
              data-testid="workspace-plan-destination"
            />
          ) : null}
        </div>
      </div>
    </li>
  )
}
