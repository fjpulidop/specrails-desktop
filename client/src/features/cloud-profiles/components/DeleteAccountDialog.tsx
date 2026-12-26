import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { Input } from '../../../components/ui/input'
import { useCloudAction } from '../hooks/useCloudAction'
import { isAccountNamed } from '../lib/account'
import { cloudApi } from '../lib/cloud-api'

/**
 * Deletes the whole account of the cloud, once the person has typed its name. What only the cloud has is brought to this computer first; what
 * cannot come is said by its name, nothing is deleted, and the name is typed again: going on without it is never one key away. Mount it when it opens.
 */
export function DeleteAccountDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const id = useId(), field = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState('')
  /** What would not be on this computer, as the person was told of it. */
  const [without, setWithout] = useState<readonly string[]>([])
  const ready = isAccountNamed(typed, name) && busy === null
  useEffect(() => { if (without.length) field.current?.focus() }, [without])

  const remove = async (): Promise<void> => {
    if (!ready) return
    const missing: string[] = []
    const done = await run('delete-account', () => cloudApi.deleteAccount(typed, without), (error) => {
      if (error.code !== 'not_all_here' || !error.details.length) return false
      missing.push(...error.details)
      return true
    })
    if (missing.length) { setTyped(''); setWithout(missing) }
    if (done) { toast.success(t('deleteAccount.done')); onClose() }
  }
  return (
    <ConfirmDialog open onOpenChange={onClose} busy={busy !== null} title={t('deleteAccount.title')} description={t('deleteAccount.goes')} confirmLabel={t(without.length ? 'deleteAccount.anyway' : 'deleteAccount.confirm')} confirmDisabled={!ready}
      onConfirm={remove} testId="delete-account-dialog" confirmTestId="delete-account-confirm">
      <p>{t('deleteAccount.stays')}</p>
      <p>{t('deleteAccount.forever')}</p>
      {without.length > 0 && (
        <div role="alert" className="space-y-1 text-destructive" data-testid="delete-account-missing">
          <p>{t('errors.not_all_here')} {t('deleteAccount.missingWhy')}</p>
          <p>{t('deleteAccount.missing')}</p>
          <ul className="max-h-40 list-disc overflow-y-auto pl-5">{without.map((missing) => <li key={missing} className="break-words">{missing || t('deleteAccount.closedProfile')}</li>)}</ul>
        </div>
      )}
      <form onSubmit={(event) => { event.preventDefault(); void remove() }}>
        <label htmlFor={id} className="mb-1.5 block text-label text-foreground">{t('deleteAccount.typeName', { name })}</label>
        <Input id={id} ref={field} value={typed} disabled={busy !== null} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => setTyped(event.target.value)} data-testid="delete-account-name" />
      </form>
    </ConfirmDialog>
  )
}
