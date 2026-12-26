import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { motion, AnimatePresence } from 'motion/react'
import { GitBranch, ChevronDown, Check, Search, Loader2, FolderGit2, Copy } from 'lucide-react'
import { useIsStreaming } from '../hooks/useAgentLive'
import { useDesktop } from '../../../hooks/useDesktop'
import { readProjectCache, writeProjectCache } from '../../../hooks/useProjectCache'
import { cn } from '../../../lib/utils'
import { projectRepositories, repositoryApiBase } from '../../projects/lib/project-repositories'
import { LiveDot } from '../../../components/ui/live-dot'

import { notifyError } from '../../../lib/notify-error'
interface GitWorktree {
  path: string
  branch: string | null
  head: string
  isMain: boolean
}

interface GitInfo {
  repositoryId?: string
  git: boolean
  branch: string | null
  detached: boolean
  dirty: boolean
  branches: string[]
  lastCommit: { hash: string; subject: string; at: string } | null
  worktrees?: GitWorktree[]
}

/** The row, as tall with one thing in it as with another: what is above it, the composer, never moves. */
const ROW = 'mt-1.5 flex h-[22px] min-w-0 items-center text-xs text-muted-foreground'

/**
 * Git strip under the composer: current branch (a THEMED dropdown — picking
 * another LOCAL branch checks it out in the project repo) + the last commit
 * subject. Styled with semantic tokens (never the native OS select) so every
 * theme restyles it. Its row is there from the start and in every mission, and
 * is empty without a project or when that is not a git repo. What was known of
 * it is seen while it is asked for again, also when the mission's turn settles
 * (the agent itself may have switched branches or committed).
 */
export function AgentGitBar({ projectId, branchOverride = null }: { projectId: string | null; branchOverride?: { branch: string; label: string } | null }) {
  if (!projectId) return <EmptyRow />
  // A mission extension (IntentSession) works in its own worktree: show that branch,
  // read-only — checking out branches in the project folder does not apply.
  if (branchOverride) return <AgentGitBranchOverride branch={branchOverride.branch} label={branchOverride.label} />
  return <AgentProjectGitBar projectId={projectId} />
}

const EmptyRow = () => <div aria-hidden className={ROW} data-testid="agent-git-bar-empty" />

function AgentGitBranchOverride({ branch, label }: { branch: string; label: string }) {
  const { t } = useTranslation('agent')
  const copy = () => {
    void navigator.clipboard?.writeText(branch).then(() => toast.success(t('git.branchCopied')), () => undefined)
  }
  return (
    <div data-testid="agent-git-bar-override" className={cn(ROW, 'gap-1.5 px-2')}>
      <GitBranch className="h-3 w-3 shrink-0 text-accent-info" aria-hidden />
      <span className="shrink-0 rounded-full border border-accent-info/35 bg-accent-info/10 px-1.5 py-px text-caption font-medium text-accent-info">{label}</span>
      <span className="min-w-0 truncate font-mono text-muted-foreground" title={branch}>{branch}</span>
      <button type="button" onClick={copy} aria-label={t('git.copyBranch')} title={t('git.copyBranch')} className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary">
        <Copy className="h-3 w-3" />
      </button>
    </div>
  )
}

function AgentProjectGitBar({ projectId }: { projectId: string }) {
  const { t } = useTranslation('agent')
  const isStreaming = useIsStreaming()
  const { projects } = useDesktop()
  const project = projects.find(project => project.id === projectId)
  const repositories = projectRepositories(project)
  const [selection, setSelection] = useState<{ projectId: string; repositoryId: string } | null>(null)
  const repositoryId = selection?.projectId === projectId ? selection.repositoryId : repositories.find(repository => repository.isPrimary)?.id
  const repository = repositories.find(repository => repository.id === repositoryId)
  const [snapshot, setSnapshot] = useState<{ key: string; value: GitInfo } | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [open, setOpen] = useState(false)
  const [repositoryOpen, setRepositoryOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const branchTriggerRef = useRef<HTMLButtonElement>(null)
  const repositoryTriggerRef = useRef<HTMLButtonElement>(null)
  const branchListRef = useRef<HTMLDivElement>(null)
  const base = `${repositoryApiBase(projectId, repositoryId)}/git`
  const scopeKey = `${base}\0${repository?.path ?? ''}`
  const scopeRef = useRef({ key: scopeKey, epoch: 0 })
  if (scopeRef.current.key !== scopeKey) scopeRef.current = { key: scopeKey, epoch: scopeRef.current.epoch + 1 }
  const scopeEpoch = scopeRef.current.epoch
  const cached = `git:${scopeKey}`
  const info = snapshot?.key === scopeKey ? snapshot.value : (!loadFailed && readProjectCache<GitInfo>(projectId, cached)) || null
  const keep = useCallback((value: GitInfo) => {
    writeProjectCache(projectId, cached, value)
    setSnapshot({ key: scopeKey, value })
  }, [projectId, cached, scopeKey])
  const refreshAbortRef = useRef<AbortController | null>(null)
  const refreshVersionRef = useRef(0)
  const mountedRef = useRef(true)
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])

  const refresh = useCallback(async () => {
    const version = ++refreshVersionRef.current
    refreshAbortRef.current?.abort()
    const controller = new AbortController()
    refreshAbortRef.current = controller
    try {
      const res = await fetch(base, { signal: controller.signal })
      if (!res.ok) throw new Error('unavailable')
      const next = await res.json() as GitInfo
      if (typeof next.git !== 'boolean' || (repositoryId && next.repositoryId && next.repositoryId !== repositoryId)) throw new Error('repository mismatch')
      if (mountedRef.current && scopeRef.current.epoch === scopeEpoch && refreshVersionRef.current === version && !controller.signal.aborted) {
        keep(next)
        setLoadFailed(false)
      }
    } catch {
      if (mountedRef.current && scopeRef.current.epoch === scopeEpoch && refreshVersionRef.current === version && !controller.signal.aborted) {
        setSnapshot(null)
        setLoadFailed(true)
      }
    }
  }, [base, repositoryId, keep, scopeEpoch])

  useEffect(() => {
    setSnapshot(null)
    setLoadFailed(false)
    setSwitching(false)
    setOpen(false)
    setRepositoryOpen(false)
    setQuery('')
    void refresh()
    return () => { ++refreshVersionRef.current; refreshAbortRef.current?.abort() }
  }, [refresh])

  // Turn settled → the agent may have committed or switched branches.
  const prevStreamingRef = useRef(isStreaming)
  useEffect(() => {
    if (prevStreamingRef.current && !isStreaming) void refresh()
    prevStreamingRef.current = isStreaming
  }, [isStreaming, refresh])

  // Click-away closes the dropdown (same pattern as AgentProjectSelector).
  useEffect(() => {
    if (!open && !repositoryOpen) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) { setOpen(false); setRepositoryOpen(false) }
    }
    // Esc closes whichever popover is open and returns focus to its trigger.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      const trigger = open ? branchTriggerRef.current : repositoryTriggerRef.current
      setOpen(false)
      setRepositoryOpen(false)
      setQuery('')
      trigger?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, repositoryOpen])

  const checkout = useCallback(async (branch: string) => {
    setOpen(false)
    setQuery('')
    if (!info?.git || !branch || branch === info.branch || switching || isStreaming || scopeRef.current.epoch !== scopeEpoch) return
    // Invalidate any read started before the branch mutation.
    ++refreshVersionRef.current
    refreshAbortRef.current?.abort()
    setSwitching(true)
    try {
      const res = await fetch(`${base}/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ branch, ...(repositoryId ? { repositoryId } : {}) }),
      })
      const data = await res.json().catch(() => ({})) as GitInfo & { error?: string }
      if (!mountedRef.current || scopeRef.current.epoch !== scopeEpoch) return
      if (!res.ok) {
        // git refused (dirty tree, unknown branch, …) and touched NOTHING —
        // surface its exact reason and re-sync the strip with the real state.
        notifyError(t('git.switchFailed'), { detail: data.error })
        void refresh()
        return
      }
      ++refreshVersionRef.current
      if (typeof data.git !== 'boolean' || (repositoryId && data.repositoryId && data.repositoryId !== repositoryId)) {
        setSnapshot(null)
        setLoadFailed(true)
        return
      }
      keep(data)
      toast.success(t('git.switched', { branch }))
    } catch {
      if (!mountedRef.current || scopeRef.current.epoch !== scopeEpoch) return
      notifyError(t('git.switchFailed'))
      void refresh()
    } finally {
      if (mountedRef.current && scopeRef.current.epoch === scopeEpoch) setSwitching(false)
    }
  }, [base, info, repositoryId, keep, scopeEpoch, switching, isStreaming, t, refresh])

  const filtered = useMemo(() => {
    if (!info) return []
    const q = query.trim().toLowerCase()
    return q ? (info.branches ?? []).filter((b) => b.toLowerCase().includes(q)) : info.branches ?? []
  }, [info, query])

  const showRepositories = repositories.length > 1 || (!!repositoryId && !repository)
  if (!info?.git && !showRepositories && !loadFailed) return <EmptyRow />

  const disabled = switching || isStreaming
  const currentLabel = info?.detached ? t('git.detached') : info?.branch ?? t('git.detached')
  // Branches living in a LINKED worktree (rails create them for parallel
  // implementation) can't be checked out here — git refuses "already checked
  // out at <path>". They render grouped with their path and copy it on click.
  const worktreeByBranch = new Map(
    (info?.worktrees ?? []).filter((w) => !w.isMain && w.branch).map((w) => [w.branch as string, w]),
  )
  const switchable = filtered.filter((b) => !worktreeByBranch.has(b))
  const inWorktrees = filtered.filter((b) => worktreeByBranch.has(b))

  const branchOptions = (): HTMLElement[] => Array.from(branchListRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
  // Arrow keys walk the branch list from the search box and between options;
  // Enter in the search box checks out the first matching branch.
  const onBranchKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const options = branchOptions()
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault()
      if (switchable[0]) void checkout(switchable[0])
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
    if (options.length === 0) return
    e.preventDefault()
    const current = options.indexOf(document.activeElement as HTMLElement)
    let next: number
    if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = options.length - 1
    else if (e.key === 'ArrowDown') next = current < 0 ? 0 : Math.min(options.length - 1, current + 1)
    else if (current <= 0) {
      // ArrowUp from the first option goes back to the search box.
      branchListRef.current?.parentElement?.querySelector<HTMLInputElement>('input')?.focus()
      return
    } else next = current - 1
    options[next].focus()
  }

  const copyWorktreePath = async (w: GitWorktree) => {
    setOpen(false)
    setQuery('')
    try {
      await navigator.clipboard.writeText(w.path)
      toast.success(t('git.worktreePathCopied'), { description: w.path })
    } catch {
      // Clipboard unavailable (permissions) — still show WHERE it lives.
      toast.info?.(w.path)
    }
  }

  return (
    <div ref={rootRef} className={cn(ROW, 'relative gap-2 px-1')} data-testid="agent-git-bar" data-agent-interactive>
      {showRepositories && <div className="relative min-w-0 shrink-0">
        <button ref={repositoryTriggerRef} type="button" aria-label={t('git.repository')} aria-haspopup="listbox" aria-expanded={repositoryOpen} disabled={switching}
          onClick={() => { setRepositoryOpen(value => !value); setOpen(false) }}
          className="flex max-w-[180px] items-center gap-1.5 rounded-md border border-border/50 bg-surface/60 px-1.5 py-0.5 text-foreground hover:bg-surface disabled:opacity-50">
          <FolderGit2 className="h-3 w-3 shrink-0 text-accent-primary" />
          <span className="truncate">{repository?.name ?? t('git.repositoryUnavailable')}</span>
          <ChevronDown className="h-3 w-3 shrink-0" />
        </button>
        {repositoryOpen && <div role="listbox" aria-label={t('git.repository')}
          className="absolute bottom-full left-0 z-20 mb-1 max-h-56 w-64 overflow-y-auto rounded-xl border border-border/60 bg-card p-1 shadow-2xl">
          {repositories.map(member => <button key={member.id} type="button" role="option" aria-selected={member.id === repositoryId}
            onClick={() => { setSelection({ projectId, repositoryId: member.id }); setRepositoryOpen(false) }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-foreground hover:bg-surface">
            <span className="min-w-0 flex-1 truncate">{member.name}</span>
            {member.id === repositoryId && <Check className="h-3 w-3" />}
          </button>)}
        </div>}
      </div>}
      {!info?.git && <span role={loadFailed ? 'status' : undefined} className="min-w-0 truncate">
        {loadFailed ? t('git.loadFailed') : info ? t('git.notGit') : <LiveDot tone="muted" size="xs" aria-hidden />}
      </span>}
      {loadFailed && <button type="button" onClick={() => void refresh()} className="shrink-0 text-accent-primary hover:underline">{t('git.retry')}</button>}
      {info?.git && <button
        ref={branchTriggerRef}
        type="button"
        aria-haspopup="listbox"
        onClick={() => { if (!disabled) { setOpen((o) => !o); setRepositoryOpen(false) } }}
        disabled={disabled}
        aria-label={t('git.branch')}
        aria-expanded={open}
        title={disabled && isStreaming ? t('git.lockedWhileWorking') : t('git.branch')}
        className="flex max-w-[220px] shrink-0 items-center gap-1.5 rounded-md border border-border/50 bg-surface/60 px-1.5 py-0.5 text-xs text-foreground transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:opacity-50"
      >
        {switching
          ? <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent-primary motion-reduce:animate-none" />
          : <GitBranch className="h-3 w-3 shrink-0 text-accent-primary" />}
        <span className="min-w-0 truncate">{currentLabel}</span>
        {info.dirty && <span aria-hidden className="-ml-1 shrink-0 text-accent-warning">*</span>}
        <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
      </button>}

      <AnimatePresence>
        {open && info?.git && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            // Anchored ABOVE the trigger — the composer hugs the bottom edge.
            className="absolute bottom-full left-0 z-20 mb-1 w-72 overflow-hidden rounded-xl border border-border/60 bg-popover shadow-2xl"
            onKeyDown={onBranchKeyDown}
          >
            <div className="flex items-center gap-2 border-b border-border/50 px-3 py-2">
              <Search className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('git.searchPlaceholder')}
                aria-label={t('git.searchPlaceholder')}
                className="w-full bg-transparent text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring placeholder:text-muted-foreground"
              />
            </div>
            <div ref={branchListRef} className="max-h-64 overflow-y-auto py-1" role="listbox" aria-label={t('git.branch')}>
              {filtered.length === 0 && (
                <div className="px-3 py-2 text-xs text-muted-foreground">{t('git.noMatches')}</div>
              )}
              {switchable.map((b, i) => (
                <motion.button
                  key={b}
                  type="button"
                  role="option"
                  aria-selected={b === info.branch}
                  onClick={() => void checkout(b)}
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.14, delay: Math.min(i * 0.02, 0.16) }}
                  className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm text-foreground hover:bg-surface/70 focus:bg-surface/70 focus:outline-none"
                >
                  <GitBranch className="h-3.5 w-3.5 shrink-0 text-accent-primary" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{b}</span>
                  {b === info.branch && <Check className="h-3.5 w-3.5 shrink-0 text-accent-primary" />}
                </motion.button>
              ))}
              {inWorktrees.length > 0 && (
                <>
                  <div className="mt-1 border-t border-border/50 px-3 pb-0.5 pt-1.5 text-label text-muted-foreground">
                    {t('git.worktrees')}
                  </div>
                  {inWorktrees.map((b, i) => {
                    const w = worktreeByBranch.get(b)!
                    return (
                      <motion.button
                        key={b}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => void copyWorktreePath(w)}
                        initial={{ opacity: 0, x: -6 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.14, delay: Math.min(i * 0.02, 0.16) }}
                        title={t('git.copyWorktreePath')}
                        className="group flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm text-foreground hover:bg-surface/70 focus:bg-surface/70 focus:outline-none"
                      >
                        <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-accent-secondary" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-xs">{b}</span>
                          <span className="block truncate text-xs text-muted-foreground">{w.path}</span>
                        </span>
                        <Copy className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                      </motion.button>
                    )
                  })}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {info?.dirty && (
        <span
          role="img"
          title={t('git.dirty')}
          aria-label={t('git.dirty')}
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-warning"
        />
      )}
      {info?.lastCommit && (
        <span className="min-w-0 flex-1 truncate" title={`${info.lastCommit.hash} · ${info.lastCommit.subject}`}>
          <span className="font-mono text-muted-foreground">{info.lastCommit.hash}</span>
          {' · '}
          {info.lastCommit.subject}
        </span>
      )}
    </div>
  )
}
