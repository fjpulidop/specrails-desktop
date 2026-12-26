// A new project: an empty Git repository the person names and places, added as a
// project, with a mission opened in it. What gets built is then defined there, with the
// agent, as any other work is.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { FolderOpen, Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { DialogBody, DialogFooter } from '../../../components/ui/dialog'
import { Input } from '../../../components/ui/input'
import { useDesktop } from '../../../hooks/useDesktop'
import { requestJson } from '../../../lib/api-response'
import { notifyError } from '../../../lib/notify-error'

const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

/** The folder a project's name becomes: its words, lower case, joined by hyphens. */
export function projectFolderName(name: string): string {
  return name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project'
}
/** Whether a location is an absolute path, on this or another system. */
const absolute = (location: string): boolean => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(location)
/** Where the project goes: the folder of its name, inside the location. */
export function projectDestination(location: string, name: string): string {
  const base = location.trim().replace(/[\\/]+$/, '')
  const separator = base.includes('\\') && !base.includes('/') ? '\\' : '/'
  return `${base}${separator}${projectFolderName(name)}`
}

export function NewProjectForm({ onBack, onCreated }: {
  onBack: () => void
  /** The project exists and is registered: the mission opens from here. A failure there is told, and the project stays. */
  onCreated: (projectId: string, idea: string) => void | Promise<void>
}) {
  const { t } = useTranslation('setup')
  const { addProject } = useDesktop()
  const [name, setName] = useState('')
  const [location, setLocation] = useState('')
  const [idea, setIdea] = useState('')
  const [creating, setCreating] = useState(false)
  const ready = name.trim().length > 0 && absolute(location.trim())

  async function create(): Promise<void> {
    if (creating) return
    if (!name.trim()) { notifyError(t('addProject.newProject.errors.nameRequired')); return }
    if (!absolute(location.trim())) { notifyError(t('addProject.newProject.errors.locationRequired')); return }
    setCreating(true)
    try {
      const created = await requestJson<{ path: string }>('/api/repositories/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ destination: projectDestination(location, name), name: name.trim() }) })
      const added = await addProject(created.path, name.trim())
      if (!added) return
      toast.success(t('addProject.newProject.toasts.created', { name: added.project.name }), { id: `project-added-${added.project.id}` })
      await onCreated(added.project.id, idea.trim())
    } catch (error) {
      notifyError(t('addProject.newProject.errors.createFailed'), { detail: error instanceof Error ? error.message : String(error) })
    } finally {
      setCreating(false)
    }
  }

  return (
    <>
      <DialogBody className="space-y-4" data-testid="new-project-form">
        <div className="space-y-1.5">
          <label htmlFor="new-project-name" className="text-label">{t('addProject.newProject.nameLabel')} <span className="text-destructive">*</span></label>
          <Input id="new-project-name" value={name} onChange={(event) => setName(event.target.value)} placeholder={t('addProject.newProject.namePlaceholder')} maxLength={80} autoFocus />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new-project-location" className="text-label">{t('addProject.newProject.locationLabel')} <span className="text-destructive">*</span></label>
          <div className="flex gap-2">
            <Input id="new-project-location" value={location} onChange={(event) => setLocation(event.target.value)} placeholder={t('addProject.newProject.locationPlaceholder')} className="flex-1" />
            {IS_TAURI && (
              <Button type="button" variant="outline" size="icon" className="shrink-0" title={t('addProject.browseForFolder')} aria-label={t('addProject.browseForFolder')}
                onClick={async () => {
                  try {
                    const { open } = await import('@tauri-apps/plugin-dialog')
                    const selected = await open({ directory: true, multiple: false, title: t('addProject.newProject.locationLabel') })
                    if (typeof selected === 'string' && selected) setLocation(selected)
                  } catch { /* no native picker here: the path can still be typed */ }
                }}>
                <FolderOpen className="h-4 w-4" />
              </Button>
            )}
          </div>
          {ready && <p className="break-all text-xs text-muted-foreground" data-testid="new-project-destination">{t('addProject.newProject.locationHint', { path: projectDestination(location, name) })}</p>}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new-project-idea" className="text-label">{t('addProject.newProject.ideaLabel')}</label>
          <textarea id="new-project-idea" rows={3} value={idea} onChange={(event) => setIdea(event.target.value)} placeholder={t('addProject.newProject.ideaPlaceholder')} maxLength={4000}
            className="w-full resize-y rounded-control border border-input bg-background px-2 py-1.5 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={creating} onClick={onBack}>{t('addProject.newProject.back')}</Button>
        <Button type="button" disabled={creating || !ready} data-testid="new-project-create" onClick={() => void create()}>
          {creating && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t('addProject.newProject.create')}
        </Button>
      </DialogFooter>
    </>
  )
}
