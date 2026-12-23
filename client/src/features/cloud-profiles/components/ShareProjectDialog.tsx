import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderInput, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { useDesktop } from '../../../hooks/useDesktop'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { cloudStore } from '../lib/cloud-store'
import { profileName } from '../lib/cloud-words'
import { profileOfProject } from '../lib/profile-projects'
import type { ProfileView } from '../lib/types'

/** Puts a project of this computer in a profile, saying first what goes and what stays. Mount it when it opens. */
export function ShareProjectDialog({ profile, onClose, onShared }: { profile: ProfileView; onClose: () => void; onShared?: (projectId: string) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const id = useId()
  const inCloud = useCloud((cloud) => cloud.projects)
  const { projects, activeProjectId } = useDesktop()
  const { busy, run } = useCloudAction()
  const local = projects.filter((project) => profileOfProject(inCloud, project.id) === 'local')
  const [chosen, setChosen] = useState(() => (local.find((project) => project.id === activeProjectId) ?? local[0])?.id ?? '')
  const share = async (): Promise<void> => {
    if (!await run('share', () => cloudApi.shareProject(chosen, profile.id))) return
    // Done, but not all of it is there yet: its profile says how much is left.
    if (cloudStore.get().profiles.find(({ id }) => id === profile.id)?.sync.state === 'offline') toast.info(t('share.later'))
    onShared?.(chosen)
    onClose()
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent size="form" showCloseButton={!busy} data-testid="share-project-dialog">
        <DialogHeader icon={<FolderInput />}>
          <DialogTitle>{t('share.title', { profile: profileName(t, profile) })}</DialogTitle>
          <DialogDescription>{t('share.body')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {local.length ? (
            <div className="space-y-1.5">
              <p id={id} className="text-label">{t('share.project')}</p>
              <Select value={chosen} onValueChange={setChosen} disabled={busy !== null}>
                <SelectTrigger aria-labelledby={id} data-testid="share-project"><SelectValue /></SelectTrigger>
                <SelectContent>{local.map((project) => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          ) : <p className="text-body text-foreground">{t('share.none')}</p>}
          <dl className="space-y-2 text-body">
            <div><dt className="text-label text-foreground">{t('share.travels')}</dt><dd className="text-muted-foreground">{t('share.travelsList')}</dd></div>
            <div><dt className="text-label text-foreground">{t('share.stays')}</dt><dd className="text-muted-foreground">{t('share.staysList')}</dd></div>
          </dl>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy !== null} onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="button" disabled={!chosen || busy !== null} onClick={() => void share()} data-testid="share-project-confirm">
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('share.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
