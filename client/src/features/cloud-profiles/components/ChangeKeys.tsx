import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { namesWords, profileName } from '../lib/cloud-words'
import type { ProfileView } from '../lib/types'

/** Whom it leaves out when the keys change: who gets none from this computer, and who may stop until it is updated. `except`: the one that goes. */
export function LeftOutByKeys({ except }: { except?: string }) {
  const { t } = useTranslation('cloudProfiles')
  const keys = useCloud((cloud) => cloud.keys)
  const [without, stops] = [keys?.without, keys?.stops].map((all) => namesWords(all?.filter(({ id }) => id !== except)))
  return (
    <>
      {without && <p className="text-body text-muted-foreground" data-testid="keys-without">{t('keys.without', { names: without })}</p>}
      {stops && <p className="text-body text-accent-warning" data-testid="keys-stops">{t('keys.stops', { names: stops })}</p>}
    </>
  )
}

/** Other keys for every profile, or for `profile`, which waits for some that this computer was not given. */
export function ChangeKeysDialog({ profile, onClose }: { profile?: ProfileView; onClose: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const name = profile && profileName(t, profile)
  const change = async (): Promise<void> => {
    if (await run('keys', () => cloudApi.changeKeys(profile?.id))) toast.info(name ? t('keys.changedOne', { profile: name }) : t('keys.changed'))
    onClose()
  }
  return (
    <ConfirmDialog open onOpenChange={onClose} busy={busy !== null} tone="default" title={name ? t('keys.oneTitle', { profile: name }) : t('keys.title')} description={t(name ? 'keys.oneBody' : 'keys.body')} confirmLabel={t('keys.confirm')}
      onConfirm={change} testId="change-keys-dialog" confirmTestId="change-keys-confirm"><LeftOutByKeys /></ConfirmDialog>
  )
}

/** The keys of the profiles: they change by themselves, and whenever the person wants. Not with a cloud that does not know how to. */
export function KeysCard() {
  const { t } = useTranslation('cloudProfiles')
  const { keys, profiles } = useCloud()
  const [changing, setChanging] = useState(false)
  if (!keys || !profiles.some(({ name }) => name !== null)) return null
  return (
    <>
      <SettingsCard title={t('keys.card')} description={t('keys.cardBody')} data-testid="cloud-keys"
        action={<Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => setChanging(true)} data-testid="change-keys">{t('keys.action')}</Button>}>
        {keys.kept.length > 0 && <p className="text-body text-accent-warning" data-testid="keys-kept">{t('keys.kept', { names: namesWords(keys.kept) })}</p>}
      </SettingsCard>
      {changing && <ChangeKeysDialog onClose={() => setChanging(false)} />}
    </>
  )
}
