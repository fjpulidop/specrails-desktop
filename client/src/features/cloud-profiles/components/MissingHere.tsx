import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Laptop, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { openAppSettings, openProjectSettings } from '../../../lib/app-settings-events'
import { openExternalUrl } from '../../../lib/tauri-shell'
import { useCloud } from '../hooks/useCloud'
import { cloudApi, CloudError } from '../lib/cloud-api'
import { profileName, refusalWords } from '../lib/cloud-words'
import type { MissingView, ProfileView } from '../lib/types'

/** The same list by itself, from the card of the profile. */
export function MissingDialog({ profile, onClose }: { profile: ProfileView; onClose: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent size="form" data-testid="missing-dialog">
        <DialogHeader icon={<Laptop />}>
          <DialogTitle>{t('missing.title')}</DialogTitle>
          <DialogDescription>{t('missing.body', { profile: profileName(t, profile) })}</DialogDescription>
        </DialogHeader>
        <DialogBody><MissingHere profileId={profile.id} onLeave={onClose} /></DialogBody>
        <DialogFooter><Button type="button" onClick={onClose}>{t('common:actions.close')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** What this computer lacks for the projects of a profile, each thing with the way to solve it. `onLeave`: the person went to one. */
export function MissingHere({ profileId, title = false, onLeave }: { profileId: string; title?: boolean; onLeave: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const [missing, setMissing] = useState<MissingView | null>(null)
  const [refusal, setRefusal] = useState<CloudError | null>(null)
  const [busy, setBusy] = useState(true)
  /** The projects of it that are open here. With one more, what was found before says nothing of it. */
  const here = useCloud((cloud) => cloud.projects.filter((project) => project.profileId === profileId && project.projectId).map(({ projectId }) => projectId).join())
  /** Only the last answer counts, and none when this is not there any more. */
  const asked = useRef(0)
  const look = useCallback(async (again: boolean): Promise<void> => {
    const mine = ++asked.current, isLast = (): boolean => mine === asked.current
    setBusy(true)
    try { const found = (await cloudApi.missing(profileId, again)).missing; if (isLast()) { setMissing(found); setRefusal(null) } }
    catch (failure) { if (isLast()) setRefusal(failure as CloudError) }
    finally { if (isLast()) setBusy(false) }
  }, [profileId])
  useEffect(() => { setMissing(null); void look(false); return () => { asked.current++ } }, [look, here])

  const go = (place: string, open: () => void) => <Go words={t('missing.goTo', { place })} onClick={() => { open(); onLeave() }} />
  const { tools = [], providers = [], projects = [], unchecked } = missing ?? {}
  const nothing = missing !== null && !unchecked && !tools.length && !providers.length && !projects.length
  return (
    <section className="space-y-3" aria-busy={busy} data-testid="missing-here">
      <div className="flex items-center justify-between gap-2">
        {title ? <h3 className="text-strong text-foreground">{t('missing.title')}</h3> : <span />}
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void look(true)} data-testid="missing-again">
          {busy ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden /> : <RefreshCw className="mr-1.5 h-3 w-3" aria-hidden />}{t(busy ? 'missing.checking' : 'missing.again')}
        </Button>
      </div>
      <div role="status" className="space-y-3 empty:hidden">
        {refusal && <p className="text-body text-destructive">{refusalWords(t, refusal.code, refusal.detail)}</p>}
        {nothing && <p className="flex items-center gap-1.5 text-body text-foreground" data-testid="missing-nothing"><CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-accent-success" aria-hidden />{t('missing.nothing')}</p>}
        {unchecked && <p className="text-caption text-muted-foreground" data-testid="missing-unchecked">{t('missing.unchecked')}</p>}
      </div>
      {tools.length > 0 && (
        <Group name={t('missing.tools')}>
          {tools.map(({ id, name, why, url }) => (
            <Lack key={id} id={id} what={name} why={[t(`missing.why.${why}`), id === 'gh' && why === 'signed_out' ? t('missing.signInGh') : ''].filter(Boolean).join('. ')}>
              {url && <Go words={t('missing.get')} onClick={() => void openExternalUrl(url)} />}
            </Lack>
          ))}
        </Group>
      )}
      {providers.length > 0 && (
        <Group name={t('settings:desktop.nav.specrailsAgents')} action={go(t('settings:desktop.nav.specrailsAgents'), () => openAppSettings('specrailsAgents', 'providers'))}>
          {providers.map(({ id, name, why }) => <Lack key={id} id={id} what={name} why={t(`missing.why.${why}`)} />)}
        </Group>
      )}
      {projects.map(({ projectId, name, variables, ofChecks = [], repositories }) => {
        const own = variables.filter((variable) => !ofChecks.includes(variable))
        return (
          <Group key={projectId} name={name}>
            {own.length > 0 && <Lack id={`${projectId}-variables`} what={own.join(', ')} why={t('missing.variables', { count: own.length })}>{go(t('settings:projectDialog.nav.environment'), () => openProjectSettings('environment', 'worktreeEnv', projectId))}</Lack>}
            {ofChecks.length > 0 && <Lack id={`${projectId}-checks`} what={ofChecks.join(', ')} why={t('missing.ofChecks', { count: ofChecks.length })}>{go(t('settings:projectDialog.nav.agentRuntime'), () => openProjectSettings('agentRuntime', 'verificationCommands', projectId))}</Lack>}
            {repositories.length > 0 && <Lack id={`${projectId}-repositories`} what={repositories.join(', ')} why={t('missing.repositories', { count: repositories.length })}>{go(t('commands:palette.settings.entries.repositories.label'), () => openProjectSettings('general', 'repositories', projectId))}</Lack>}
          </Group>
        )
      })}
    </section>
  )
}

function Group({ name, action, children }: { name: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-2"><h4 className="min-w-0 flex-1 truncate text-label text-muted-foreground">{name}</h4>{action}</div>
      <ul className="divide-y divide-border">{children}</ul>
    </div>
  )
}
function Lack({ id, what, why, children }: { id: string; what: string; why: string; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-2 py-1.5" data-testid={`missing-${id}`}>
      <div className="min-w-0 flex-1"><p className="select-text break-words text-body text-foreground">{what}</p><p className="text-caption text-muted-foreground">{why}</p></div>
      {children}
    </li>
  )
}
const Go = ({ words, onClick }: { words: string; onClick: () => void }) => <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={onClick}>{words}</Button>
