import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Smartphone } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { Switch } from '../../../components/ui/switch'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { waitingComputers } from '../lib/profile-projects'
import type { ComputerView, Named } from '../lib/types'
import { LeftOutByKeys } from './ChangeKeys'
import { InsideList } from './InsideList'
import { Letters } from './Letters'
import { AcceptedMeans } from './OrdersCard'
import { PairedHere, usePairedHere } from './PairedHere'
import { useRemoval } from './RemoveComputerDialog'

/** A phone of the person asks to come in. What it means is in the dialog, with the letters. */
export function WaitingPhonesCard({ onLook }: { onLook: (phone: ComputerView) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const waiting = waitingComputers(useCloud()).filter(({ phone }) => phone)
  const { busy, run } = useCloudAction()
  if (!waiting.length) return null
  return (
    <SettingsCard title={t('phones.waitingTitle')} description={t('phones.waitingBody')} data-testid="cloud-waiting-phones">
      <ul className="divide-y divide-border">
        {waiting.map((phone) => { const { id, name } = phone; return (
          <li key={id} className="flex flex-wrap items-center gap-2 py-2" data-testid={`waiting-${id}`}>
            <Smartphone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <p className="min-w-[8rem] flex-1 break-words text-label text-foreground">{name}</p>
            <Button type="button" disabled={busy !== null} onClick={() => onLook(phone)} data-testid={`look-${id}`}>{t('phones.look')}</Button>
            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void run(`refuse:${id}`, () => cloudApi.removeComputer(id))} data-testid={`refuse-${id}`}>{t('waiting.refuse')}</Button>
          </li>
        ) })}
      </ul>
    </SettingsCard>
  )
}

const NONE = 'none'
/**
 * What a phone will read, what changes for the computers, and the letters. `replaces`: the old one goes once this one is in. Coming in does
 * not let it ask this computer for anything: that is another yes, and it is no until the person says it.
 */
export function LetPhoneInDialog({ phone: asked, onClose, onCode }: { phone: ComputerView; onClose: () => void; onCode: (code: string) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const id = useId()
  const computers = useCloud((cloud) => cloud.computers), phone = computers.find((one) => one.id === asked.id) ?? asked
  const old = computers.filter((other) => other.phone && other.state === 'approved' && other.id !== phone.id)
  const [replaces, setReplaces] = useState(NONE), canAsk = useCloud((cloud) => cloud.orders.ready), [asks, setAsks] = useState(false)
  const { busy: entering, run } = useCloudAction()
  const removal = useRemoval(onCode), busy = entering !== null || removal.busy, paired = usePairedHere(replaces === NONE ? null : replaces)
  const letIn = async (): Promise<void> => {
    if (!await run('let-in', () => cloudApi.letIn(phone.id, phone.letters!))) return
    // It is in whatever becomes of this: if it fails that is said, and it is left turned off.
    if (canAsk && asks) await run('accept', () => cloudApi.acceptOrders(phone.id, true))
    if (replaces !== NONE) await removal.remove(replaces, paired.cut)
    onClose()
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent size="form" showCloseButton={!busy} data-testid="let-phone-in">
        <DialogHeader icon={<Smartphone />}>
          <DialogTitle>{t('phones.title', { phone: phone.name })}</DialogTitle>
          <DialogDescription>{t('phones.reads')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <p className="text-body text-foreground">{t('phones.keys')}</p>
          <LeftOutByKeys except={phone.id} />
          {old.length > 0 && (
            <div className="space-y-1.5">
              <p id={id} className="text-label">{t('phones.replaces')}</p>
              <Select value={replaces} onValueChange={setReplaces} disabled={busy}>
                <SelectTrigger aria-labelledby={id} data-testid="phone-replaces"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('phones.replacesNone')}</SelectItem>
                  {old.map((other) => <SelectItem key={other.id} value={other.id}>{other.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {replaces !== NONE && <div className="space-y-1.5 text-caption text-muted-foreground"><p>{t('phones.replacesHint')}</p><PairedHere paired={paired} disabled={busy} /></div>}
            </div>
          )}
          {canAsk && (
            <div className="space-y-1.5 border-t border-border pt-3">
              <div className="flex items-center justify-between gap-3">
                <p id={`${id}-asks`} className="text-label">{t('phones.orders')}</p>
                <Switch checked={asks} disabled={busy} onCheckedChange={setAsks} aria-labelledby={`${id}-asks`} aria-describedby={`${id}-means`} data-testid="phone-asks" />
              </div>
              <p id={`${id}-means`} className="text-caption text-muted-foreground">{t('orders.acceptBody', { computer: phone.name })} {t('phones.ordersLater')}</p>
              {asks && <ul className="list-disc space-y-1 pl-4 text-caption text-muted-foreground"><AcceptedMeans phone /></ul>}
            </div>
          )}
          <div className="border-t border-border pt-3">
            {phone.letters && <Letters letters={phone.letters} />}
            <p className="text-caption text-muted-foreground">{phone.letters ? t('entry.compare', { computer: phone.name }) : t('phones.noLetters')}</p>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="button" disabled={!phone.letters || busy || paired.waiting} onClick={() => void letIn()} data-testid="let-phone-in-confirm">
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('waiting.letIn')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The phones that read the profiles, apart from the computers. */
export function PhonesCard({ onRemove }: { onRemove: (phone: Named) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const phones = useCloud((cloud) => cloud.computers).filter(({ phone, state }) => phone && state === 'approved')
  if (!phones.length) return null
  return <SettingsCard title={t('phones.card')} data-testid="cloud-phones"><InsideList all={phones} onRemove={onRemove} /></SettingsCard>
}
