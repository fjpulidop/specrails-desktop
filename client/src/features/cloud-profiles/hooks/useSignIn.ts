import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../../../lib/notify-error'
import { openExternalUrl } from '../../../lib/tauri-shell'
import { cloudApi } from '../lib/cloud-api'
import { useCloud } from './useCloud'
import { useCloudAction } from './useCloudAction'

/** Signing in happens in the browser; the app learns the outcome by itself. `waiting`: it is open there. */
export function useSignIn(): { waiting: boolean; busy: boolean; signIn: () => void } {
  const { t } = useTranslation('cloudProfiles')
  const cloud = useCloud()
  const { busy, run } = useCloudAction()
  const [opened, setOpened] = useState(false)
  const over = cloud.session !== 'out' || !!cloud.signInError
  // Signed out later on, it starts from the beginning.
  useEffect(() => { if (over) setOpened(false) }, [over])
  const signIn = (): void => {
    void run('sign-in', async () => {
      const { url } = await cloudApi.signIn()
      setOpened(true)
      if (!await openExternalUrl(url)) { setOpened(false); notifyError(t('account.browserBlocked')) }
    })
  }
  return { waiting: opened && !over, busy: busy !== null, signIn }
}
