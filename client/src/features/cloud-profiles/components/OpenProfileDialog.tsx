import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderDown, Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { Input } from '../../../components/ui/input'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import type { RunState } from '../../../components/ui/run-state/run-state'
import { notifyError } from '../../../lib/notify-error'
import { cn } from '../../../lib/utils'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloneRoot } from '../lib/clone-root'
import { cloudApi, CloudError } from '../lib/cloud-api'
import { byHandWords, profileName, refusalWords } from '../lib/cloud-words'
import { canPickFolder, pickFolder } from '../lib/pick-folder'
import type { CloudProjectView, OpeningItem, OpeningPlan, OpeningView, ProfileView } from '../lib/types'
import { MissingHere } from './MissingHere'
import { OpenProjectDialog } from './OpenProjectDialog'

/**
 * Opens on this computer every project of a profile. It asks where the copies go, saying what will be done; then it says how
 * each one goes, and at the end what this computer still lacks. It goes on without this dialog: mount it to see it again.
 */
export function OpenProfileDialog({ profile, onClose }: { profile: ProfileView; onClose: () => void }) {
  const opening = useCloud((cloud) => cloud.opening)
  const [choosing, setChoosing] = useState<CloudProjectView | null>(null)
  const mine = opening?.profileId === profile.id ? opening : null
  const leave = (): void => {
    // Everything was opened and seen: there is nothing to come back to.
    if (mine && !mine.running && mine.items.every(({ state }) => state === 'opened')) void cloudApi.closeOpening(profile.id).catch(() => undefined)
    onClose()
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next) leave() }}>
      <DialogContent size="form" data-testid="open-profile-dialog">
        {mine ? <Progress profile={profile} opening={mine} onChoose={setChoosing} onClose={leave} onLeave={onClose} /> : <Ask profile={profile} onChoose={setChoosing} onClose={onClose} />}
        {choosing && <OpenProjectDialog project={choosing} onClose={() => setChoosing(null)} />}
      </DialogContent>
    </Dialog>
  )
}

/** The person is still writing the folder. */
const WRITING_MS = 350
interface Answer { folder: string; plan?: OpeningPlan; refusal?: CloudError }
/** What would be done with that folder. The last answer stays while the next one comes: `current` says whether it is of this folder. */
function usePlan(profileId: string, folder: string, inCloud: readonly CloudProjectView[]): { answer: Answer | null; current: boolean } {
  const [answer, setAnswer] = useState<Answer | null>(null)
  useEffect(() => {
    if (!folder) return
    let late = false
    const say = (next: Answer): void => { if (!late) setAnswer(next) }
    const timer = setTimeout(() => { cloudApi.planOpening(profileId, folder).then(({ plan }) => say({ folder, plan }), (refusal: CloudError) => say({ folder, refusal })) }, WRITING_MS)
    return () => { late = true; clearTimeout(timer) }
  }, [profileId, folder, inCloud])
  return { answer: folder ? answer : null, current: answer?.folder === folder }
}

interface Step { profile: ProfileView; onChoose: (project: CloudProjectView) => void; onClose: () => void }
function Ask({ profile, onChoose, onClose }: Step) {
  const { t } = useTranslation('cloudProfiles')
  const id = useId()
  const inCloud = useCloud((cloud) => cloud.projects)
  // One profile at a time: the clones of two would fight for the same disk and network.
  const other = useCloud((cloud) => cloud.opening?.running ? cloud.profiles.find((item) => item.id === cloud.opening!.profileId) : undefined)
  const { busy, run } = useCloudAction()
  const [folder, setFolder] = useState('')
  useEffect(() => { void cloneRoot().then((root) => setFolder((said) => said || root)) }, [])
  const { answer, current } = usePlan(profile.id, folder.trim(), inCloud)
  const { plan, refusal } = answer ?? {}
  const of = (how: OpeningPlan['items'][number]['how']) => plan?.items.filter((item) => item.how === how) ?? []
  const clones = of('clone'), links = of('link'), manual = of('manual'), doubts = manual.filter(({ candidates }) => candidates?.length), count = clones.length + links.length
  const ready = current && count > 0 && !other && busy === null
  const choose = async (): Promise<void> => {
    const chosen = await pickFolder().catch((failure: unknown) => { notifyError(t('open.chooseFailed'), { detail: String(failure) }); return null })
    if (chosen) setFolder(chosen)
  }
  const kind = (key: 'clone' | 'link', items: typeof clones) => items.length > 0 && (
    <div data-testid={`open-profile-${key}`}>
      <p className="text-body text-foreground">{t(`openAll.${key}`, { count: items.length })}</p>
      <p className="line-clamp-2 break-words text-caption text-muted-foreground">{items.map(({ name }) => name).join(', ')}</p>
      {key === 'link' && <p className="text-caption text-muted-foreground">{t('openAll.linkHint')}</p>}
    </div>
  )
  const forPerson = (words: string, items: typeof manual) => items.length > 0 && (
    <div className="space-y-1">
      <p className="text-body text-foreground">{words}</p>
      <ul className="divide-y divide-border">{items.map((item) => { const project = inCloud.find((one) => one.id === item.id); return <Line key={item.id} id={item.id} name={item.name} state="needs-input" why={byHandWords(t, project, item.candidates)} onChoose={project && (() => onChoose(project))} /> })}</ul>
    </div>
  )
  return (
    <>
      <DialogHeader icon={<FolderDown />}>
        <DialogTitle>{t('openAll.title', { profile: profileName(t, profile) })}</DialogTitle>
        <DialogDescription>{t('openAll.body')}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form id={`${id}-form`} className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (ready) void run('open', () => cloudApi.openProfile(profile.id, folder.trim())) }}>
          <div className="space-y-1.5">
            <label htmlFor={`${id}-folder`} className="text-label">{t('openAll.folder')}</label>
            <div className="flex gap-2">
              <Input id={`${id}-folder`} value={folder} aria-describedby={`${id}-hint`} aria-invalid={refusal ? true : undefined} disabled={busy !== null} onChange={(event) => setFolder(event.target.value)} data-testid="open-profile-folder" />
              {canPickFolder() && <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void choose()}>{t('open.choose')}</Button>}
            </div>
            <p id={`${id}-hint`} className="text-caption text-muted-foreground">{t('openAll.folderHint')}</p>
          </div>
          <div role="status" className={cn('space-y-3', !current && answer && 'opacity-60')} data-testid="open-profile-plan">
            {!answer && folder.trim() && <p className="flex items-center gap-1.5 text-body text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{t('openAll.looking')}</p>}
            {refusal && <p className="break-words text-body text-destructive">{refusalWords(t, refusal.code, refusal.detail)}</p>}
            {kind('clone', clones)}{kind('link', links)}
            {plan && !plan.items.length && <p className="text-body text-foreground">{t('openAll.nothing')}</p>}
            {other && <p className="text-body text-foreground">{t('openAll.other', { profile: profileName(t, other) })}</p>}
          </div>
          {forPerson(t('openAll.doubt'), doubts)}{forPerson(t('openAll.manual'), manual.filter((item) => !doubts.includes(item)))}
        </form>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>{t('common:actions.cancel')}</Button>
        <Button type="submit" form={`${id}-form`} disabled={!ready} data-testid="open-profile-confirm">
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{count ? t('openAll.confirm', { count }) : t('common:actions.open')}
        </Button>
      </DialogFooter>
    </>
  )
}

const LAMP = { waiting: 'queued', opening: 'working', opened: 'done', manual: 'needs-input', failed: 'failed' } as const satisfies Record<OpeningItem['state'], RunState>

/** `onLeave`: the person goes to solve something, and the list waits for them. */
function Progress({ profile, opening: { folder, running, items }, onChoose, onClose, onLeave }: Step & { opening: OpeningView; onLeave: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const inCloud = useCloud((cloud) => cloud.projects)
  const { busy, run } = useCloudAction()
  const done = items.filter(({ state }) => state === 'opened').length, total = items.length
  // What is by hand stays by hand however many times it is asked.
  const again = !running && items.some(({ state }) => state === 'failed' || state === 'waiting')
  const close = async (): Promise<void> => { await run('close', () => cloudApi.closeOpening(profile.id)); onClose() }
  return (
    <>
      <DialogHeader icon={<FolderDown />}>
        <DialogTitle>{t(running ? 'openAll.titleRunning' : 'openAll.title', { profile: profileName(t, profile) })}</DialogTitle>
        <DialogDescription role="status">{running ? t('openAll.running', { done, total }) : done === total ? t('openAll.nothing') : t('openAll.ended', { done, total })}</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-5">
        <ul className="divide-y divide-border" aria-label={t('openAll.list')}>
          {items.map(({ id, name, state, why, detail, candidates }) => {
            const project = inCloud.find((one) => one.id === id), stopped = state === 'waiting' && !running
            return <Line key={id} id={id} name={name} state={LAMP[state]} words={t(`openAll.state.${stopped ? 'stopped' : state}`)}
              why={state === 'manual' ? byHandWords(t, project, candidates) : why && refusalWords(t, why, detail)} onChoose={project && (state === 'manual' || state === 'failed') ? () => onChoose(project) : undefined} />
          })}
        </ul>
        {!running && done > 0 && <MissingHere profileId={profile.id} title onLeave={onLeave} />}
      </DialogBody>
      <DialogFooter start={running ? <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void close()} data-testid="open-profile-stop">{t('openAll.stop')}</Button> : undefined}>
        {running ? <Button type="button" onClick={onClose} data-testid="open-profile-leave">{t('open.background')}</Button> : (
          <>
            <Button type="button" variant={again ? 'ghost' : 'default'} disabled={busy !== null} onClick={() => void close()} data-testid="open-profile-done">{t('openAll.done')}</Button>
            {again && <Button type="button" disabled={busy !== null} onClick={() => void run('again', () => cloudApi.openProfile(profile.id, folder))} data-testid="open-profile-again">
              {busy === 'again' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('openAll.again')}
            </Button>}
          </>
        )}
      </DialogFooter>
    </>
  )
}

/** One project: how it goes, and when it is for the person, why and the way to its folder. */
function Line({ id, name, state, words, why, onChoose }: { id: string; name: string; state: RunState; words?: string; why?: string; onChoose?: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  return (
    <li className="flex items-start gap-2 py-1.5" data-testid={`opening-${id}`} data-state={state}>
      <RunStateGlyph state={state} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2"><span className="min-w-0 flex-1 truncate text-body text-foreground">{name}</span>{words && <span className="shrink-0 text-caption text-muted-foreground">{words}</span>}</p>
        {why && <p className="break-words text-caption text-muted-foreground">{why}</p>}
      </div>
      {onChoose && <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={onChoose} data-testid={`opening-choose-${id}`}>{t('openAll.choose')}</Button>}
    </li>
  )
}
