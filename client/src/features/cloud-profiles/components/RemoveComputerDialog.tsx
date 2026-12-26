import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { cloudStore } from '../lib/cloud-store'
import { phoneMayHear } from '../lib/profile-projects'
import type { Named } from '../lib/types'
import { LeftOutByKeys } from './ChangeKeys'
import { PairedHere, usePairedHere } from './PairedHere'

/**
 * Takes a computer or a phone out of the account. The recovery code may go with it, because whoever is out knew something of it:
 * then the new one is made at once, and `onCode` shows it. `before`: what is done here first, whether or not the cloud answers. Answers
 * whether it is out.
 */
export function useRemoval(onCode: (code: string) => void): { busy: boolean; remove: (id: string, before: () => Promise<void>) => Promise<boolean> } {
  const { busy, run } = useCloudAction()
  const remove = async (id: string, before: () => Promise<void>): Promise<boolean> => {
    const hadCode = cloudStore.get().recovery.exists
    if (!await run('remove', async () => { await before(); return cloudApi.removeComputer(id) })) return false
    if (hadCode && !cloudStore.get().recovery.exists) await run('recovery', async () => onCode((await cloudApi.createRecoveryCode()).code))
    return true
  }
  return { busy: busy !== null, remove }
}

/** Says what goes with it and what does not before it is removed. Mount it when it opens. */
export function RemoveComputerDialog({ computer, onClose, onCode }: { computer: Named; onClose: () => void; onCode: (code: string) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const changesKeys = useCloud((cloud) => cloud.keys !== undefined), hasCode = useCloud((cloud) => cloud.recovery.exists), hears = useCloud(phoneMayHear)
  const { busy, remove } = useRemoval(onCode), paired = usePairedHere(computer.id)
  return (
    <ConfirmDialog open onOpenChange={onClose} busy={busy} title={t('computers.removeTitle', { computer: computer.name })} description={t(changesKeys ? 'computers.removeKeys' : 'computers.removeBody')} confirmLabel={t('computers.remove')} confirmDisabled={paired.waiting}
      onConfirm={async () => { await remove(computer.id, paired.cut); onClose() }} testId="remove-computer-dialog" confirmTestId="remove-computer-confirm">
      <p>{t(changesKeys ? 'computers.staysThere' : 'computers.sameKeys')}</p>
      {hasCode && <p>{t(changesKeys ? 'computers.removeCode' : 'computers.removeCodeOf')}</p>}
      {changesKeys && <LeftOutByKeys except={computer.id} />}
      {hears && !paired.isPhone && <p data-testid="remove-finish">{t('computers.removeFinish')}</p>}
      <PairedHere paired={paired} disabled={busy} />
    </ConfirmDialog>
  )
}
