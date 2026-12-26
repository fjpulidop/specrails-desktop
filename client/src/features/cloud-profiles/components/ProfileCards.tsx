import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud, FolderDown, FolderInput, FolderOpen, Plus } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { OverflowActions } from '../../../components/ui/overflow-actions'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import { useDesktop } from '../../../hooks/useDesktop'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { openingWords, problemWords, profileName, sinceWords, syncWords } from '../lib/cloud-words'
import type { CloudProjectView, ProfileView } from '../lib/types'
import { MissingDialog } from './MissingHere'
import { NameDialog } from './NameDialog'
import { OpenProfileDialog } from './OpenProfileDialog'
import { OpenProjectDialog } from './OpenProjectDialog'
import { openingState } from './ProfileOpening'
import { ProfileWays } from './ProfileWays'
import { ShareProjectDialog } from './ShareProjectDialog'

/** The profiles, one card each with its projects, and a new one. */
export function ProfileCards() {
  const { t } = useTranslation('cloudProfiles')
  const { profiles } = useCloud()
  const { busy, run } = useCloudAction()
  const [naming, setNaming] = useState(false)
  return (
    <>
      {profiles.map((profile) => <ProfileCard key={profile.id} profile={profile} />)}
      <SettingsCard title={t('profiles.new.title')} description={t('profiles.new.body')} data-testid="cloud-new-profile"
        action={<Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => setNaming(true)} data-testid="new-profile"><Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden />{t('profiles.new.action')}</Button>} />
      {naming && <NameDialog open onOpenChange={setNaming} title={t('profiles.new.title')} label={t('profiles.new.label')} confirmLabel={t('profiles.new.confirm')} busy={busy !== null}
        onSubmit={(name) => void run('create', () => cloudApi.createProfile(name)).then((done) => { if (done) setNaming(false) })} />}
    </>
  )
}

function ProfileCard({ profile }: { profile: ProfileView }) {
  const { t } = useTranslation('cloudProfiles')
  const cloud = useCloud()
  const { projects: here } = useDesktop()
  const { busy, run } = useCloudAction()
  const [open, setOpen] = useState<'rename' | 'delete' | 'share' | 'all' | 'missing' | null>(null)
  const [opening, setOpening] = useState<CloudProjectView | null>(null)
  const [stopping, setStopping] = useState<{ how: 'leave' | 'remove'; project: CloudProjectView } | null>(null)
  const name = profileName(t, profile)
  const projects = cloud.projects.filter(({ profileId }) => profileId === profile.id)
  const notHere = projects.filter(({ projectId }) => !here.some(({ id }) => id === projectId)).length
  // The way back to it, while it runs or has something to say.
  const all = cloud.opening?.profileId === profile.id ? cloud.opening : null
  const { problem, at, state } = profile.sync
  // Up to date is now, whenever the last change came: only when it stopped is the time worth telling.
  const stopped = at !== null && (state === 'offline' || state === 'attention')
  const settle = async (): Promise<void> => {
    const { how, project } = stopping!
    await run(how, () => how === 'leave' ? cloudApi.leaveProject(project.id) : cloudApi.removeProject(project.id))
    setStopping(null)
  }
  return (
    <SettingsCard data-testid={`cloud-profile-${profile.id}`} title={<span className="flex items-center gap-1.5"><Cloud className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{name}</span></span>}
      description={[syncWords(t, profile), stopped ? t('sync.lastTime', { when: sinceWords(at) }) : ''].filter(Boolean).join(' · ')}
      action={<OverflowActions label={t('profiles.actions', { profile: name })} disabled={busy !== null} testId={`profile-more-${profile.id}`} items={[
        ...(profile.name === null ? [] : [{ id: 'rename', label: t('rename'), onSelect: () => setOpen('rename'), testId: `profile-rename-${profile.id}` }]),
        ...(notHere < projects.length ? [{ id: 'missing', label: t('missing.title'), onSelect: () => setOpen('missing'), testId: `profile-missing-${profile.id}` }] : []),
        { id: 'delete', label: t('profiles.delete'), destructive: true, onSelect: () => setOpen('delete'), testId: `profile-delete-${profile.id}` },
      ]} />}>
      {problem && <p role="status" className="text-body text-accent-warning" data-testid={`profile-problem-${profile.id}`}>{problemWords(t, problem, projects.map((project) => project.name))}</p>}
      <ProfileWays profile={profile} />
      {projects.length ? (
        <ul className="divide-y divide-border">
          {projects.map((project) => {
            const isHere = here.some(({ id }) => id === project.projectId)
            return (
              <li key={project.id} className="flex items-center gap-2 py-1.5" data-testid={`cloud-project-${project.id}`}>
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-body text-foreground">{project.name}</span>
                {!isHere && <span className="shrink-0 text-caption text-muted-foreground">{t('projects.notHere')}</span>}
                {!isHere && <Button type="button" variant="outline" size="sm" onClick={() => setOpening(project)} data-testid={`cloud-project-open-${project.id}`}>{t('projects.openHere')}</Button>}
                <OverflowActions label={t('projects.actions', { project: project.name })} disabled={busy !== null} testId={`cloud-project-more-${project.id}`} items={[
                  ...(isHere ? [{ id: 'leave', label: t('projects.leave'), hint: t('projects.leaveHint'), onSelect: () => setStopping({ how: 'leave' as const, project }), testId: `cloud-project-leave-${project.id}` }] : []),
                  { id: 'remove', label: t('projects.remove'), hint: t('projects.removeHint'), destructive: true, onSelect: () => setStopping({ how: 'remove', project }), testId: `cloud-project-remove-${project.id}` },
                ]} />
              </li>
            )
          })}
        </ul>
      ) : <p className="text-body text-muted-foreground">{t('projects.empty')}</p>}
      {profile.name !== null && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => setOpen('share')} data-testid={`profile-share-${profile.id}`}>
            <FolderInput className="mr-1.5 h-3.5 w-3.5" aria-hidden />{t('profiles.moveHere')}
          </Button>
          {(all || notHere > 1) && (
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen('all')} data-testid={`profile-open-all-${profile.id}`}>
              {all ? <RunStateGlyph state={openingState(all)} className="mr-1.5" /> : <FolderDown className="mr-1.5 h-3.5 w-3.5" aria-hidden />}{all ? openingWords(t, all, name) : t('openAll.action')}
            </Button>
          )}
        </div>
      )}
      {open === 'rename' && <NameDialog open onOpenChange={() => setOpen(null)} title={t('profiles.renameTitle')} label={t('profiles.new.label')} initial={profile.name ?? ''} confirmLabel={t('common:actions.save')} busy={busy !== null}
        onSubmit={(next) => void run('rename', () => cloudApi.renameProfile(profile.id, next)).then((done) => { if (done) setOpen(null) })} />}
      {open === 'share' && <ShareProjectDialog profile={profile} onClose={() => setOpen(null)} />}
      {open === 'all' && <OpenProfileDialog profile={profile} onClose={() => setOpen(null)} />}
      {open === 'missing' && <MissingDialog profile={profile} onClose={() => setOpen(null)} />}
      {opening && <OpenProjectDialog project={opening} onClose={() => setOpening(null)} />}
      <ConfirmDialog open={open === 'delete'} onOpenChange={() => setOpen(null)} busy={busy !== null} title={t('profiles.deleteTitle', { profile: name })} description={t('profiles.deleteBody')} confirmLabel={t('profiles.delete')}
        onConfirm={async () => { await run('delete', () => cloudApi.deleteProfile(profile.id)); setOpen(null) }} testId="delete-profile-dialog" confirmTestId="delete-profile-confirm" />
      <ConfirmDialog open={stopping !== null} onOpenChange={() => setStopping(null)} busy={busy !== null} tone={stopping?.how === 'leave' ? 'default' : 'destructive'} title={t(`projects.${stopping?.how ?? 'leave'}Title`, { project: stopping?.project.name ?? '' })}
        description={t(`projects.${stopping?.how ?? 'leave'}Body`)} confirmLabel={t(`projects.${stopping?.how ?? 'leave'}`)} onConfirm={settle} testId="stop-sharing-dialog" confirmTestId="stop-sharing-confirm" />
    </SettingsCard>
  )
}
