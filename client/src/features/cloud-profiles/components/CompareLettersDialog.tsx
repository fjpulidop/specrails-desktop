import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import type { ComputerView } from '../lib/types'
import { Letters } from './Letters'

/**
 * The letters of this computer and one that is in already, which another one let in. The person looks at both: until they have,
 * keys do not pass between the two and neither is obeyed by the other. It is not a usual confirmation: there the answer has the focus, and
 * here it takes looking.
 */
export function CompareLettersDialog({ computer, onClose, onCompared }: { computer: Pick<ComputerView, 'id' | 'name' | 'compare' | 'phone'>; onClose: () => void; onCompared?: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const letters = computer.compare
  const same = async (): Promise<void> => {
    if (!await run('compare', () => cloudApi.compare(computer.id, letters!))) return
    onClose()
    onCompared?.()
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent size="confirm" data-testid="compare-letters">
        <DialogHeader>
          <DialogTitle>{t('compare.title', { computer: computer.name })}</DialogTitle>
          <DialogDescription>{t(computer.phone ? 'compare.bodyPhone' : 'compare.body', { computer: computer.name })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-2">
          {letters && <Letters letters={letters} />}
          <p className="text-body text-foreground">{t(computer.phone ? 'compare.whyPhone' : 'compare.why')}</p>
          <p className="text-body text-muted-foreground">{t('compare.differ', { computer: computer.name })}</p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy !== null} onClick={onClose}>{t('compare.later')}</Button>
          <Button type="button" disabled={!letters || busy !== null} onClick={() => void same()} data-testid="compare-letters-same">
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('entry.same')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
