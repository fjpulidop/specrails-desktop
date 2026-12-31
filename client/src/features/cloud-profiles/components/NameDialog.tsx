import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { Input } from '../../../components/ui/input'

/** Asks for one name: of a new profile, or a new one for a profile or a computer. Mount it when it opens. */
export function NameDialog({ open, onOpenChange, title, description, label, initial = '', confirmLabel, busy, onSubmit }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  label: string
  initial?: string
  confirmLabel: string
  busy: boolean
  onSubmit: (name: string) => void
}) {
  const { t } = useTranslation('common')
  const id = useId()
  const [name, setName] = useState(initial)
  const ready = !!name.trim() && name.trim() !== initial
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="confirm" data-testid="cloud-name-dialog" {...(description ? {} : { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <DialogBody>
          <form id={`${id}-form`} onSubmit={(event) => { event.preventDefault(); if (ready && !busy) onSubmit(name.trim()) }}>
            <label htmlFor={id} className="mb-1.5 block text-label text-foreground">{label}</label>
            <Input id={id} value={name} maxLength={60} autoFocus disabled={busy} onChange={(event) => setName(event.target.value)} data-testid="cloud-name" />
          </form>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>{t('actions.cancel')}</Button>
          <Button type="submit" form={`${id}-form`} disabled={!ready || busy} data-testid="cloud-name-confirm">
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
