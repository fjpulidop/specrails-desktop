// Putting a Spec in a chain: at the end of one that exists, or as the first of a new one.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../../components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../../components/ui/select'
import { useSpecChains } from '../../hooks/useSpecChains'
import { specApi } from '../../lib/spec-record-api'
import type { SpecState } from '../../lib/spec-record'
import { useSpecAction } from '../spec-panel/spec-actions'

const NEW = 'new'
const FIELD = 'h-8 w-full rounded-control border border-input bg-background px-2 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50'

export function AddToChainDialog({ open, onOpenChange, projectId, specId, specState, conversationId }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  specId: number
  specState: SpecState
  /** A new chain made from a conversation's own Spec is that conversation's plan. */
  conversationId?: string | null
}) {
  const { t } = useTranslation('specPanel')
  // A chain that was launched takes only saved Specs; one that finished takes none.
  const chains = useSpecChains(projectId).filter((chain) => chain.state === 'draft' || (chain.state !== 'done' && specState === 'saved'))
  // Until the person chooses: the first chain there is, else a new one. The chains may arrive after the dialog opens.
  const [picked, setPicked] = useState<string | null>(null)
  const [name, setName] = useState('')
  const { busy, run } = useSpecAction()
  useEffect(() => { if (open) { setPicked(null); setName('') } }, [open])
  const target = picked ?? chains[0]?.id ?? NEW
  const setTarget = setPicked
  const chosen = chains.find((chain) => chain.id === target)
  const valid = chosen ? true : name.trim().length > 0

  const confirm = (): void => {
    void run('add-to-chain', async () => {
      if (chosen) await specApi.changeChain(projectId, chosen.id, { specs: [...chosen.members.map((member) => member.id), specId] })
      else await specApi.createChain(projectId, { name: name.trim(), specs: [specId], ...(conversationId ? { conversationId } : {}) })
      onOpenChange(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="form" data-testid="chain-add-dialog">
        <DialogHeader>
          <DialogTitle>{t('chain.add.title')}</DialogTitle>
          <DialogDescription>{t('chain.add.description')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 py-1">
          {chains.length > 0 && (
            <div className="flex flex-col gap-1 text-label text-muted-foreground">
              <span id="chain-add-target-label">{t('chain.add.existing')}</span>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger className="h-8 text-body text-foreground" aria-labelledby="chain-add-target-label" data-testid="chain-add-target"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {chains.map((chain) => <SelectItem key={chain.id} value={chain.id}>{chain.name}</SelectItem>)}
                  <SelectItem value={NEW}>{t('chain.add.newChain')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {!chosen && (
            <label className="flex flex-col gap-1 text-label text-muted-foreground">
              {t('chain.add.name')}
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder={t('chain.add.namePlaceholder')} maxLength={120} data-testid="chain-add-name" className={FIELD} />
            </label>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => onOpenChange(false)}>{t('common:actions.cancel')}</Button>
          <Button type="button" disabled={busy !== null || !valid} data-testid="chain-add-confirm" onClick={confirm}>
            {busy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t('chain.add.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
