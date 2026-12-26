import type { TFunction } from 'i18next'
import { notifyError } from '../../../lib/notify-error'
import { openExternalUrl } from '../../../lib/tauri-shell'

// The same as `server/modules/cloud-profiles/domain/contract.ts`, which a test compares.

/** What the cloud keeps of a person, and for how long. It is offered wherever they sign in. */
export const PRIVACY_URL = 'https://specrails.dev/privacy'
/** Whether that is the account, by its name on GitHub as people write it: with the @ or without, in any case. */
export const isAccountNamed = (typed: string, name: string): boolean => name !== '' && typed.trim().replace(/^@/, '').toLowerCase() === name.trim().toLowerCase()

export async function openPrivacyNotice(t: TFunction<'cloudProfiles'>): Promise<void> {
  if (!await openExternalUrl(PRIVACY_URL)) notifyError(t('account.browserBlocked'))
}
