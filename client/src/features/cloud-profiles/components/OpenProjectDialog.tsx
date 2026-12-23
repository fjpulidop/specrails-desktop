import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderOpen, Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { Input } from '../../../components/ui/input'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { useDesktop } from '../../../hooks/useDesktop'
import { notifyError } from '../../../lib/notify-error'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloneRoot } from '../lib/clone-root'
import { cloudApi } from '../lib/cloud-api'
import { canPickFolder, pickFolder } from '../lib/pick-folder'
import { profileOfProject, remoteToClone } from '../lib/profile-projects'
import type { CloudProjectView } from '../lib/types'

type Way = 'clone' | 'folder' | 'project'

/** `git@github.com:me/shop.git` → `shop`: the folder a copy gets. */
const folderName = (remote: string): string => remote.split(/[/:]/).filter(Boolean).pop()?.replace(/\.git$/, '') || 'project'

/** The folder a copy gets when the person says nothing else: beside a project they already have. */
const beside = (path: string | undefined, name: string): string => path ? `${path.replace(/[^\\/]+[\\/]*$/, '')}${name}` : ''

const inside = (folder: string, name: string): string => `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') && !folder.includes('/') ? '\\' : '/'}${name}`

/** Opens on this computer a project another one put in the cloud. Mount it when it opens. */
export function OpenProjectDialog({ project, onClose, onOpened }: { project: CloudProjectView; onClose: () => void; onOpened?: (projectId: string) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const id = useId()
  const { projects, activeProjectId } = useDesktop()
  const inCloud = useCloud((cloud) => cloud.projects)
  const { busy, run } = useCloudAction()
  const local = projects.filter((item) => profileOfProject(inCloud, item.id) === 'local')
  // Nothing for one that this app cannot clone: the person clones it by hand and opens its folder.
  const remote = remoteToClone(project)
  const ways: Way[] = [...(remote ? ['clone' as const] : []), 'folder', ...(local.length ? ['project' as const] : [])]
  // A project of this computer with its very name is most likely it: offered first.
  const twin = local.find((item) => item.name.toLowerCase() === project.name.toLowerCase())
  const [way, setWay] = useState<Way>(twin ? 'project' : ways[0]!)
  const [destination, setDestination] = useState(() => remote ? beside((projects.find((item) => item.id === activeProjectId) ?? projects[0])?.path, folderName(remote)) : '')
  // The first project of a computer has none to go beside: its copy goes where the app puts its own.
  const [unplaced] = useState(remote !== null && !destination ? folderName(remote) : null)
  useEffect(() => {
    if (unplaced) void cloneRoot().then((root) => { if (root) setDestination((said) => said || inside(root, unplaced)) })
  }, [unplaced])
  const [path, setPath] = useState('')
  const [existing, setExisting] = useState(twin?.id ?? '')
  // A clone may take long: it goes on without this dialog, and what comes of it is told all the same.
  const left = useRef(false)
  const leave = (): void => { left.current = true; onClose() }
  const cloning = busy === 'clone'
  const value = way === 'clone' ? destination.trim() : way === 'folder' ? path.trim() : existing

  const choose = async (): Promise<void> => {
    const folder = await pickFolder().catch((failure: unknown) => { notifyError(t('open.chooseFailed'), { detail: String(failure) }); return null })
    if (!folder) return
    if (way === 'clone') setDestination(inside(folder, folderName(remote!)))
    else setPath(folder)
  }
  const open = async (): Promise<void> => {
    const opened = await run(way, () => cloudApi.openProject(project.id, way === 'clone' ? { destination: value } : way === 'folder' ? { path: value } : { projectId: value }))
    if (!opened || left.current) return
    onOpened?.(opened.projectId)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next && (!busy || cloning)) leave() }}>
      <DialogContent size="form" showCloseButton={!busy || cloning} data-testid="open-project-dialog">
        <DialogHeader icon={<FolderOpen />}>
          <DialogTitle>{t('open.title', { name: project.name })}</DialogTitle>
          <DialogDescription>{t('open.body')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form id={`${id}-form`} onSubmit={(event) => { event.preventDefault(); if (value && !busy) void open() }}>
            <fieldset disabled={busy !== null} className="min-w-0 space-y-4">
              {ways.length > 1 && <SegmentedControl<Way> value={way} onChange={setWay} label={t('open.how')} options={ways.map((item) => ({ value: item, label: t(`open.way.${item}`), testId: `open-way-${item}` }))} />}
              {way === 'project' ? (
                <div className="space-y-1.5">
                  <p id={`${id}-project`} className="text-label">{t('open.project')}</p>
                  <Select value={existing || undefined} onValueChange={setExisting}>
                    <SelectTrigger aria-labelledby={`${id}-project`} data-testid="open-existing"><SelectValue placeholder={t('open.projectPlaceholder')} /></SelectTrigger>
                    <SelectContent>{local.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
                  </Select>
                  <p className="text-caption text-muted-foreground">{t('open.projectHint')}</p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor={`${id}-path`} className="text-label">{t(way === 'clone' ? 'open.destination' : 'open.folder')}</label>
                  <div className="flex gap-2">
                    <Input id={`${id}-path`} value={way === 'clone' ? destination : path} aria-describedby={`${id}-hint`} onChange={(event) => (way === 'clone' ? setDestination : setPath)(event.target.value)} data-testid="open-path" />
                    {canPickFolder() && <Button type="button" variant="outline" onClick={() => void choose()}>{t('open.choose')}</Button>}
                  </div>
                  <p id={`${id}-hint`} className="break-words text-caption text-muted-foreground">{way === 'clone' ? t('open.destinationHint', { remote }) : project.remote ? t('open.folderHintOf', { remote: project.remote }) : t('open.folderHint')}</p>
                </div>
              )}
            </fieldset>
          </form>
          {cloning && <p role="status" className="mt-4 text-body text-muted-foreground">{t('open.cloning')}</p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy !== null && !cloning} onClick={leave} data-testid="open-project-leave">{t(cloning ? 'open.background' : 'common:actions.cancel')}</Button>
          <Button type="submit" form={`${id}-form`} disabled={!value || busy !== null} data-testid="open-project-confirm">
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t(way === 'clone' ? 'open.confirmClone' : 'open.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
