import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import type { ComputerView } from '../lib/types'
import { Letters } from './Letters'

/**
 * The letters of this computer and one that is in already. The person looks at both: until they have, on this one, that computer is
 * not obeyed here, however it is called. It is not a usual confirmation: there the answer has the focus, and here it takes looking.
 */
export function CompareLettersDialog({ computer, onClose, onCompared }: { computer: Pick<ComputerView, 'id' | 'name' | 'compare'>; onClose: () => void; onCompared?: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const letters = computer.compare
  const same = async (): Promise<void> => {
    const done = await run('compare', () => cloudApi.compare(computer.id, letters!))
    if (!done) return
    onClose()
    onCompared?.()
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent size="confirm" data-testid="compare-letters">
        <DialogHeader>
          <DialogTitle>{t('orders.compare.title', { computer: computer.name })}</DialogTitle>
          <DialogDescription>{t('orders.compare.body')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-2">
          {letters && <Letters letters={letters} />}
          <p className="text-body text-muted-foreground">{t('orders.compare.differ', { computer: computer.name })}</p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy !== null} onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="button" disabled={!letters || busy !== null} onClick={() => void same()} data-testid="compare-letters-same">
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('entry.same')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
