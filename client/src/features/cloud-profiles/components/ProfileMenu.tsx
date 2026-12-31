import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, Cloud, CloudOff, Laptop, Layers, LogIn, type LucideIcon } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../../../components/ui/dropdown-menu'
import { LiveDot } from '../../../components/ui/live-dot'
import { openAppSettings } from '../../../lib/app-settings-events'
import { cn } from '../../../lib/utils'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { useProjectFollowsProfile } from '../hooks/useShownProjects'
import { useSignIn } from '../hooks/useSignIn'
import { openPrivacyNotice } from '../lib/account'
import { cloudApi } from '../lib/cloud-api'
import { openingWords, profileName, syncWords } from '../lib/cloud-words'
import { openingDialog } from '../lib/opening-dialog'
import { conflictsOfProfile, needsAttention, shownProfile, waitingComputers } from '../lib/profile-projects'
import { ProfileOpeningHost } from './ProfileOpening'

const NameDialog = lazy(() => import('./NameDialog').then((module) => ({ default: module.NameDialog })))

/** The room left of the centred search field of the title bar, so a long name gives way instead of running under it. */
const TRIGGER_ROOM = 'min(11rem, max(4rem, calc(50vw - min(180px, 20vw) - 200px)))'

function Choice({ icon: Icon, name, hint, hintTone, checked, onSelect, testId }: { icon: LucideIcon; name: string; hint?: string; hintTone?: string; checked: boolean; onSelect: () => void; testId: string }) {
  return (
    <DropdownMenuItem aria-current={checked || undefined} onSelect={onSelect} data-testid={testId} className="items-start">
      <Check aria-hidden className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', !checked && 'invisible')} />
      <Icon aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-foreground">{name}</span>
        {hint && <span className={cn('text-caption', hintTone ?? 'text-muted-foreground')}>{hint}</span>}
      </span>
    </DropdownMenuItem>
  )
}

/** An action with, under it, the line that says why it is there. The indent is the check's. */
function Action({ label, hint, icon: Icon, onSelect, disabled, testId }: { label: string; hint?: string; icon?: LucideIcon; onSelect: () => void; disabled?: boolean; testId: string }) {
  return (
    <DropdownMenuItem onSelect={onSelect} disabled={disabled} data-testid={testId} className={cn('shrink-0 items-start', !Icon && 'pl-[1.875rem]')}>
      {Icon && <Icon aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
      <span className="flex min-w-0 flex-col">
        <span>{label}</span>
        {hint && <span className="text-caption text-muted-foreground">{hint}</span>}
      </span>
    </DropdownMenuItem>
  )
}

/**
 * The profile menu of the title bar: which projects the app shows (the ones only on this
 * computer, those of a profile, or all), how up to date each profile is, and the way to sign
 * in. It does not exist while the feature is switched off.
 */
export function ProfileMenu() {
  const { t } = useTranslation('cloudProfiles')
  const cloud = useCloud()
  const { busy, run } = useCloudAction()
  const signIn = useSignIn()
  const [naming, setNaming] = useState(false)
  useProjectFollowsProfile()
  if (!cloud.enabled) return null

  const shown = shownProfile(cloud)
  const profile = cloud.profiles.find(({ id }) => id === shown)
  const name = profile ? profileName(t, profile) : t(shown === 'local' ? 'menu.local' : 'menu.all')
  const Icon = profile ? Cloud : shown === 'local' ? Laptop : Layers
  const attention = needsAttention(cloud), localClashes = conflictsOfProfile(cloud, 'local') > 0
  const offline = !attention && (profile ? [profile] : shown === 'all' ? cloud.profiles : []).some(({ sync }) => sync.state === 'offline')
  const label = [t('menu.trigger', { name }), attention ? t('sync.attention') : offline ? t('sync.offline') : ''].filter(Boolean).join('. ')
  const choose = (active: string): void => { if (active !== cloud.active) void run('active', () => cloudApi.setActive(active)) }
  const create = async (value: string): Promise<void> => {
    if (await run('create', async () => cloudApi.setActive((await cloudApi.createProfile(value)).id))) setNaming(false)
  }
  const waiting = waitingComputers(cloud)[0]
  const { opening } = cloud, whole = opening && cloud.profiles.find(({ id }) => id === opening.profileId)
  const toSettle = waiting ? t('menu.computerWaiting', { computer: waiting.name }) : cloud.conflicts.length ? t('menu.conflicts', { count: cloud.conflicts.length }) : undefined

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={label}
          title={label}
          data-testid="profile-menu"
          className="flex h-6 min-w-0 shrink-0 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground focus-visible:outline focus-visible:outline-ring"
          style={{ WebkitAppRegion: 'no-drag', maxWidth: TRIGGER_ROOM } as React.CSSProperties}
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{name}</span>
          {attention && <LiveDot tone="warning" pulsing={false} size="xs" data-testid="profile-menu-attention" aria-hidden />}
          {offline && <CloudOff className="h-3 w-3 shrink-0" data-testid="profile-menu-offline" aria-hidden />}
          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label={t('menu.label')} className="flex max-h-[calc(100vh-3.5rem)] w-72 flex-col">
          {/* Many profiles scroll; what can be done stays in sight. */}
          <div role="group" className="min-h-0 overflow-y-auto">
            <Choice icon={Laptop} name={t('menu.local')} hint={t(localClashes ? 'sync.attention' : 'menu.localHint')} hintTone={localClashes ? 'text-accent-warning' : undefined} checked={shown === 'local'} onSelect={() => choose('local')} testId="profile-local" />
            {cloud.session === 'in' && cloud.profiles.map((item) => {
              const clashes = conflictsOfProfile(cloud, item.id) > 0
              return (
                <Choice key={item.id} icon={Cloud} name={profileName(t, item)} hint={clashes ? t('sync.attention') : syncWords(t, item)} hintTone={clashes || item.sync.state === 'attention' ? 'text-accent-warning' : undefined}
                  checked={shown === item.id} onSelect={() => choose(item.id)} testId={`profile-${item.id}`} />
              )
            })}
            {cloud.session === 'in' && cloud.profiles.length > 0 && <Choice icon={Layers} name={t('menu.all')} checked={shown === 'all'} onSelect={() => choose('all')} testId="profile-all" />}
          </div>
          <DropdownMenuSeparator className="shrink-0" />
          {cloud.session === 'out' && (signIn.waiting
            ? <Action icon={LogIn} label={t('account.waitingBrowser')} hint={t('account.openAgain')} onSelect={signIn.signIn} disabled={signIn.busy} testId="profile-sign-in-waiting" />
            : <Action icon={LogIn} label={t('account.signIn')} hint={cloud.signInError ? t(`account.failed.${cloud.signInError}`) : t('menu.signInHint')} onSelect={signIn.signIn} disabled={signIn.busy} testId="profile-sign-in" />)}
          {cloud.session === 'out' && <DropdownMenuItem onSelect={() => void openPrivacyNotice(t)} className="shrink-0 pl-[1.875rem] text-caption text-muted-foreground" data-testid="profile-privacy">{t('account.privacy')}</DropdownMenuItem>}
          {cloud.session === 'waiting' && <Action label={t('entry.title')} hint={t('menu.waitingHint')} onSelect={() => openAppSettings('profiles')} testId="profile-waiting" />}
          {/* The way back to it also with the sidebar folded. */}
          {opening && whole && <Action label={openingWords(t, opening, profileName(t, whole))} onSelect={() => openingDialog.show(whole.id)} testId="profile-opening" />}
          {cloud.session === 'in' && <Action label={t('menu.new')} onSelect={() => setNaming(true)} disabled={busy !== null} testId="profile-new" />}
          {(cloud.session === 'in' || cloud.conflicts.length > 0) && <Action label={t('menu.manage')} hint={toSettle} onSelect={() => openAppSettings('profiles')} testId="profile-manage" />}
        </DropdownMenuContent>
      </DropdownMenu>
      <ProfileOpeningHost />
      {naming && (
        <Suspense fallback={null}>
          <NameDialog open onOpenChange={setNaming} title={t('profiles.new.title')} description={t('profiles.new.body')} label={t('profiles.new.label')} confirmLabel={t('profiles.new.confirm')} busy={busy === 'create'} onSubmit={(value) => void create(value)} />
        </Suspense>
      )}
    </>
  )
}
