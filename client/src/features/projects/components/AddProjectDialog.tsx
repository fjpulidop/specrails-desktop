import { CloneRepositoryDialog } from './CloneRepositoryDialog'
import { isPublicProvider } from '../../providers/lib/provider-capabilities'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { FolderOpen, Plus, X } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'

const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../../../components/ui/dialog'
import { useDesktop } from '../../../hooks/useDesktop'
import { FEATURE_PROJECT_BUILDER } from '../../../lib/feature-flags'
import { FolderGit2, MessagesSquare, Sparkles } from 'lucide-react'
import { usePrerequisites } from '../hooks/usePrerequisites'
import { PrerequisitesPanel } from './PrerequisitesPanel'
import { InstallInstructionsModal } from './InstallInstructionsModal'
import { NewProjectForm } from './NewProjectForm'

import { notifyError } from '../../../lib/notify-error'
interface AddProjectDialogProps {
  open: boolean
  onClose: () => void
  /** Opens the Project Builder (greenfield path). When absent the chooser
   *  pre-screen is skipped and the dialog behaves exactly as before. */
  onOpenBuilder?: () => void
  /** Opens a mission with no project whose agent asks for the goal and sets
   *  the project up from the conversation (workspace plan). */
  onTalkInMission?: () => void
  /** A new, empty project was created from the dialog: the mission in it opens from here.
   *  When wired, "New project" is this short form and not the Project Builder. */
  onProjectCreated?: (projectId: string, idea: string) => void | Promise<void>
}

export function AddProjectDialog({ open, onClose, onOpenBuilder, onTalkInMission, onProjectCreated }: AddProjectDialogProps) {
  // Existing|New chooser pre-screen (add-project-builder). Only when the
  // Project Builder is enabled AND the parent wired the Builder open callback;
  // otherwise the dialog is byte-identical to the pre-Builder behaviour.
  const builderEnabled = FEATURE_PROJECT_BUILDER && !!onOpenBuilder
  // "New project" is offered when there is a way to make one: the short form, or the Builder.
  const newEnabled = !!onProjectCreated || builderEnabled
  const chooserEnabled = newEnabled || !!onTalkInMission
  const [step, setStep] = useState<'choose' | 'existing' | 'new'>(chooserEnabled ? 'choose' : 'existing')
  const [projectPath, setProjectPath] = useState('')
  const [projectName, setProjectName] = useState('')
  const [additionalPaths, setAdditionalPaths] = useState<string[]>([])
  const [workspacePaths, setWorkspacePaths] = useState('')
  const [isAdding, setIsAdding] = useState(false)
  // Providers are auto-detected server-side (global-core-zero-friction) — the
  // dialog only surfaces a warning when nothing is detected. Registration is
  // never blocked on providers: the project registers and offers providers as
  // soon as one is detected.
  const [availableProviders, setAvailableProviders] = useState<Record<string, boolean>>({ claude: true })
  const [installModalOpen, setInstallModalOpen] = useState(false)

  const { t } = useTranslation('setup')
  const { addProject } = useDesktop()
  const { status: prereqStatus, isLoading: prereqLoading, error: prereqError, recheck: prereqRecheck } = usePrerequisites({ enabled: open })

  const missingToolsLabel = useMemo(() => {
    if (!prereqStatus || prereqStatus.ok) return null
    const labels = prereqStatus.missingRequired.map((item) => item.label)
    if (labels.length === 0) return null
    return t('addProject.toolsRequired', { tools: labels.join(', '), count: labels.length })
  }, [prereqStatus, t])

  // Soft block: only enforce gating when we have a definitive negative answer.
  // If the fetch errored we let the user proceed and rely on the server install guard.
  const prereqsBlock = prereqStatus !== null && !prereqStatus.ok && !prereqError

  useEffect(() => {
    if (!open) return
    fetch('/api/available-providers')
      .then((r) => r.json())
      .then((data: Record<string, unknown>) => {
        // Only used for the zero-providers-detected warning banner.
        const avail: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(data)) {
          if (k === 'tiers' || k === 'providerIssues' || k === 'launchDescriptors') continue
          if (typeof v === 'boolean' && isPublicProvider(k)) avail[k] = v
        }
        setAvailableProviders(avail)
      })
      .catch(() => { /* ignore — defaults to claude */ })
  }, [open])

  async function handleAdd() {
    if (isAdding) return
    const trimmedPath = projectPath.trim()
    if (!trimmedPath) {
      notifyError(t('addProject.errors.pathRequired'))
      return
    }

    setIsAdding(true)
    try {
      // No provider selection: the server registers with the detected set and
      // assembles the workspace silently in the background (no wizard).
      const roots = additionalPaths.map((path) => ({ path: path.trim() })).filter((root) => root.path)
      const workspaces = workspacePaths.trim() ? workspacePaths.split('\n').map(item => item.trim()).filter(Boolean) : undefined
      const data = workspaces
        ? await addProject(trimmedPath, projectName.trim() || undefined, undefined, roots, workspaces)
        : roots.length ? await addProject(trimmedPath, projectName.trim() || undefined, undefined, roots)
        : await addProject(trimmedPath, projectName.trim() || undefined)
      if (!data) return
      toast.success(t('addProject.toasts.registered', { name: data.project.name }))
      resetAndClose()
    } catch (err) {
      notifyError(t('addProject.errors.addFailed'), { detail: (err as Error).message })
    } finally {
      setIsAdding(false)
    }
  }

  function resetAndClose() {
    setProjectPath('')
    setProjectName('')
    setAdditionalPaths([])
    setWorkspacePaths('')
    setStep(chooserEnabled ? 'choose' : 'existing')
    onClose()
  }

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) resetAndClose()
  }

  const noProviderAvailable = !Object.values(availableProviders).some(Boolean)

  if (step === 'choose') {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent size="form">
          <DialogHeader icon={<FolderOpen />}>
            <DialogTitle>{t('addProject.title')}</DialogTitle>
            <DialogDescription>{t('addProject.chooser.description')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid grid-cols-2 gap-3">
            {onTalkInMission && (
              <button
                type="button"
                data-testid="chooser-mission"
                onClick={() => { resetAndClose(); onTalkInMission() }}
                className="col-span-2 flex items-start gap-3 rounded-lg border border-foreground/20 bg-foreground/[0.03] p-4 text-left transition-colors hover:border-foreground/30 hover:bg-foreground/[0.06] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <MessagesSquare className="mt-0.5 h-5 w-5 shrink-0 text-foreground" aria-hidden />
                <span className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{t('addProject.chooser.missionTitle')}</span>
                  <span className="text-xs text-muted-foreground">{t('addProject.chooser.missionDescription')}</span>
                </span>
              </button>
            )}
            <button
              type="button"
              data-testid="chooser-existing"
              onClick={() => setStep('existing')}
              className={`${newEnabled ? '' : 'col-span-2 '}group flex flex-col items-start gap-2 rounded-lg border border-border p-4 text-left transition-colors hover:border-foreground/20 hover:bg-foreground/[0.03] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring`}
            >
              <FolderGit2 className="h-5 w-5 text-muted-foreground transition-colors group-hover:text-foreground" aria-hidden />
              <span className="text-sm font-medium">{t('addProject.chooser.existingTitle')}</span>
              <span className="text-xs text-muted-foreground">{t('addProject.chooser.existingDescription')}</span>
            </button>
            {newEnabled && <button
              type="button"
              data-testid="chooser-new"
              onClick={() => { if (onProjectCreated) setStep('new'); else { resetAndClose(); onOpenBuilder?.() } }}
              className="group flex flex-col items-start gap-2 rounded-lg border border-border p-4 text-left transition-colors hover:border-foreground/20 hover:bg-foreground/[0.03] focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <Sparkles className="h-5 w-5 text-muted-foreground transition-colors group-hover:text-foreground" aria-hidden />
              <span className="text-sm font-medium">{t('addProject.chooser.newTitle')}</span>
              <span className="text-xs text-muted-foreground">{t(onProjectCreated ? 'addProject.newProject.chooserDescription' : 'addProject.chooser.newDescription')}</span>
            </button>}
          </DialogBody>
        </DialogContent>
      </Dialog>
    )
  }

  if (step === 'new' && onProjectCreated) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent size="form" data-testid="new-project-dialog">
          <DialogHeader icon={<Sparkles />}>
            <DialogTitle>{t('addProject.newProject.title')}</DialogTitle>
            <DialogDescription>{t('addProject.newProject.description')}</DialogDescription>
          </DialogHeader>
          <NewProjectForm onBack={() => setStep('choose')} onCreated={async (projectId, idea) => { resetAndClose(); await onProjectCreated(projectId, idea) }} />
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="wide" data-testid="existing-project-dialog">
        <DialogHeader icon={<FolderOpen />}>
          <DialogTitle>{t('addProject.title')}</DialogTitle>
          <DialogDescription>
            {t('addProject.description')}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4 overflow-x-hidden">
        {noProviderAvailable && (
          <p className="text-xs text-destructive bg-destructive/10 rounded-md p-2">
            {t('addProject.noProviderDetected')}{' '}
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 text-xs"
              onClick={() => setInstallModalOpen(true)}
            >
              {t('prerequisites.moreInfo')}
            </Button>
          </p>
        )}

        <PrerequisitesPanel
          status={prereqStatus}
          isLoading={prereqLoading}
          error={prereqError}
          onMoreInfo={() => setInstallModalOpen(true)}
          onRefresh={prereqRecheck}
        />

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="add-project-path" className="text-label">
              {t('addProject.pathLabel')} <span className="text-destructive">*</span>
            </label>
            <div className="flex gap-2">
              <Input
                id="add-project-path"
                placeholder={t('addProject.pathPlaceholder')}
                value={projectPath}
                onChange={(e) => setProjectPath(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) handleAdd() }}
                autoFocus
                className="flex-1"
              />
              {IS_TAURI && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  title={t('addProject.browseForFolder')}
                  aria-label={t('addProject.browseForFolder')}
                  onClick={async () => {
                    try {
                      const { open } = await import('@tauri-apps/plugin-dialog')
                      const selected = await open({ directory: true, multiple: false, title: t('addProject.selectProjectFolder') })
                      if (typeof selected === 'string' && selected) {
                        setProjectPath(selected)
                        if (!projectName) {
                          setProjectName(selected.split(/[\\/]/).filter(Boolean).pop() ?? '')
                        }
                      }
                    } catch {
                      // Tauri dialog not available — user can still type path
                    }
                  }}
                >
                  <FolderOpen className="w-4 h-4" />
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {t('addProject.pathHint')}
            </p>
            <CloneRepositoryDialog disabled={isAdding} onCloned={setProjectPath} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="add-project-name" className="text-label">
              {t('addProject.nameLabel')} <span className="text-muted-foreground">{t('addProject.optional')}</span>
            </label>
            <Input
              id="add-project-name"
              placeholder={t('addProject.namePlaceholder')}
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) handleAdd() }}
            />
            <p className="text-xs text-muted-foreground">
              {t('addProject.nameHint')}
            </p>
          </div>

          {/* Multi-repository fields are progressive: most projects are one repo. */}
          <details className="group rounded-md border border-border px-3 py-2" data-testid="add-project-advanced">
            <summary className="cursor-pointer select-none text-label text-foreground rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t('common:repositories.advanced')}
            </summary>
            <div className="mt-3 space-y-4">
              <label className="block space-y-1.5 text-label">{t('common:repositories.workspacePath')}
                <textarea className="flex min-h-20 w-full rounded-control border border-input bg-background px-3 py-2 text-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={workspacePaths} disabled={isAdding} onChange={(event) => setWorkspacePaths(event.target.value)} placeholder={projectPath} />
                <span className="block font-normal text-muted-foreground">{t('common:repositories.workspaceHint')}</span>
              </label>
              <fieldset className="space-y-2" disabled={isAdding}>
                <legend className="text-label">{t('common:repositories.additional')}</legend>
                <p className="text-xs text-muted-foreground">{t('common:repositories.sharedBacklog')}</p>
                {additionalPaths.map((path, index) => (
                  <div key={index} className="flex gap-2">
                    <Input aria-label={t('common:repositories.folderNumber', { number: index + 2 })} value={path}
                      placeholder={t('addProject.pathPlaceholder')}
                      onChange={(event) => setAdditionalPaths((paths) => paths.map((value, i) => i === index ? event.target.value : value))} />
                    <Button type="button" variant="ghost" size="icon" aria-label={t('common:repositories.removeFolder')}
                      onClick={() => setAdditionalPaths((paths) => paths.filter((_, i) => i !== index))}><X className="h-4 w-4" /></Button>
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" onClick={async () => {
                  if (IS_TAURI) {
                    try {
                      const { open } = await import('@tauri-apps/plugin-dialog')
                      const selected = await open({ directory: true, multiple: true })
                      if (selected) setAdditionalPaths((paths) => [...paths, ...(Array.isArray(selected) ? selected : [selected])])
                      return
                    } catch { /* Manual entry remains available. */ }
                  }
                  setAdditionalPaths((paths) => [...paths, ''])
                }}><Plus className="mr-1 h-3.5 w-3.5" />{t('common:repositories.addFolder')}</Button>
                <CloneRepositoryDialog disabled={isAdding} onCloned={(path) => setAdditionalPaths((paths) => [...paths, path])} />
              </fieldset>
            </div>
          </details>

        </div>
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" onClick={resetAndClose} disabled={isAdding}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            onClick={handleAdd}
            disabled={isAdding || !projectPath.trim() || prereqsBlock || prereqLoading}
            title={prereqsBlock ? missingToolsLabel ?? undefined : undefined}
            data-testid="add-project-submit"
          >
            {isAdding ? t('addProject.adding') : t('addProject.submit')}
          </Button>
        </DialogFooter>

        <InstallInstructionsModal
          open={installModalOpen}
          onClose={() => setInstallModalOpen(false)}
          status={prereqStatus}
          onRecheck={prereqRecheck}
          isRechecking={prereqLoading}
        />
      </DialogContent>
    </Dialog>
  )
}
