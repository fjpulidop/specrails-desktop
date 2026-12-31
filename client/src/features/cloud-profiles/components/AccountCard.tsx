import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { useSignIn } from '../hooks/useSignIn'
import { openPrivacyNotice } from '../lib/account'
import { cloudApi } from '../lib/cloud-api'
import { cloudStore } from '../lib/cloud-store'
import { DeleteAccountDialog } from './DeleteAccountDialog'

/** Who is signed in, and the way in and out. `onCreateCode`: the way out of leaving the profiles without a key. */
export function AccountCard({ onCreateCode }: { onCreateCode: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const cloud = useCloud()
  const { busy, run } = useCloudAction()
  const signIn = useSignIn()
  const [leaving, setLeaving] = useState<'ask' | 'only-key' | null>(null)
  const [deleting, setDeleting] = useState(false)
  // It may end meanwhile, from here or from another computer: the question is not there when they sign in again.
  useEffect(() => { if (cloud.session !== 'in') setDeleting(false) }, [cloud.session])

  if (cloud.session === 'out') {
    return (
      <SettingsCard title={t('account.title')} description={t('account.what')} data-testid="cloud-account">
        <p className="text-body text-muted-foreground">{t('account.private')}</p>
        {cloud.signInError && <p role="alert" className="text-body text-destructive" data-testid="cloud-sign-in-error">{[t(`account.failed.${cloud.signInError}`), cloud.putOut && cloud.signInError !== 'signed_out' && t('account.stillHere')].filter(Boolean).join(' ')}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant={signIn.waiting ? 'outline' : 'default'} disabled={signIn.busy} onClick={signIn.signIn} data-testid="cloud-sign-in">
            {signIn.busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t(signIn.waiting ? 'account.openAgain' : 'account.signIn')}
          </Button>
          {signIn.waiting && <p role="status" className="text-body text-muted-foreground">{t('account.waitingBrowser')}</p>}
          <button type="button" onClick={() => void openPrivacyNotice(t)} data-testid="cloud-privacy"
            className="rounded-sm text-caption text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t('account.privacy')}</button>
        </div>
      </SettingsCard>
    )
  }

  const leave = async (force: boolean): Promise<void> => {
    let onlyKey = false
    await run('sign-out', () => cloudApi.signOut(force), (error) => (onlyKey = error.code === 'only_key' && !force))
    setLeaving(onlyKey ? 'only-key' : null)
  }
  // Nothing on screen moves when there was nothing new: it is said.
  const update = async (): Promise<void> => {
    if (await run('update', cloudApi.updateNow) && cloudStore.get().profiles.every(({ sync }) => sync.state === 'synced')) toast.success(t('sync.synced'))
  }
  return (
    <SettingsCard title={t('account.title')} description={cloud.account ? t('account.signedIn', { name: cloud.account.name }) : undefined} data-testid="cloud-account"
      action={(
        <div className="flex shrink-0 gap-2">
          {cloud.session === 'in' && (
            <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void update()} data-testid="cloud-update-now">
              {busy === 'update' && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t('account.updateNow')}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => setLeaving('ask')} data-testid="cloud-sign-out">{t('account.signOut')}</Button>
        </div>
      )}>
      {cloud.session === 'in' && <p className="text-caption text-muted-foreground">{t('account.limits')}</p>}
      {cloud.account?.canDelete && <div><Button type="button" variant="ghost" size="sm" className="-ml-2 text-destructive hover:text-destructive" disabled={busy !== null} onClick={() => setDeleting(true)} data-testid="cloud-delete-account">{t('account.delete')}</Button></div>}
      {deleting && cloud.account && <DeleteAccountDialog name={cloud.account.name} onClose={() => setDeleting(false)} />}
      <ConfirmDialog open={leaving === 'ask'} onOpenChange={() => setLeaving(null)} tone="default" busy={busy !== null} title={t('signOut.title')} description={t('signOut.body')} confirmLabel={t('account.signOut')}
        onConfirm={() => leave(false)} testId="sign-out-dialog" confirmTestId="sign-out-confirm" />
      {/* The code comes first and has the focus: what loses the profiles for good is never one key away. */}
      <ConfirmDialog open={leaving === 'only-key'} onOpenChange={() => setLeaving(null)} tone="default" stackedFooter title={t('signOut.onlyKeyTitle')} description={t('signOut.onlyKeyBody')} confirmLabel={t('recovery.create')} confirmDisabled={busy !== null}
        secondaryAction={<Button type="button" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy !== null} onClick={() => void leave(true)} data-testid="sign-out-force">
          {busy !== null && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('signOut.force')}
        </Button>}
        onConfirm={() => { setLeaving(null); onCreateCode() }} testId="only-key-dialog" confirmTestId="sign-out-create-code" />
    </SettingsCard>
  )
}
