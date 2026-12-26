import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, KeyRound, Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'

/** What opens the profiles when no computer is left that can. */
export function RecoveryCard({ creating, onCreate }: { creating: boolean; onCreate: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const { recovery } = useCloud()
  const [replacing, setReplacing] = useState(false)
  return (
    <SettingsCard title={t('recovery.title')} description={t('recovery.body')} data-testid="cloud-recovery">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body text-foreground">{t(recovery.exists ? 'recovery.exists' : 'recovery.none')}</p>
        <Button type="button" variant="outline" size="sm" disabled={creating} onClick={() => (recovery.exists ? setReplacing(true) : onCreate())} data-testid="recovery-create">
          {creating && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t(recovery.exists ? 'recovery.replace' : 'recovery.create')}
        </Button>
      </div>
      {recovery.renew && <p className="text-body text-accent-warning" data-testid="recovery-renew">{t('recovery.renew')}</p>}
      <ConfirmDialog open={replacing} onOpenChange={setReplacing} tone="default" title={t('recovery.replaceTitle')} description={t('recovery.replaceBody')} confirmLabel={t('recovery.replace')}
        onConfirm={() => { setReplacing(false); onCreate() }} testId="recovery-replace-dialog" confirmTestId="recovery-replace-confirm" />
    </SettingsCard>
  )
}

/** The code: it closes only when the person says it is kept. */
export function RecoveryCodeDialog({ code, onKept }: { code: string; onKept: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const [copied, setCopied] = useState(false)
  const [kept, setKept] = useState(false)
  const copy = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(code); setCopied(true) } catch { /* it is on screen and can be selected */ }
  }
  return (
    <Dialog open onOpenChange={() => { if (kept) onKept() }}>
      <DialogContent size="confirm" showCloseButton={false} data-testid="recovery-dialog">
        <DialogHeader icon={<KeyRound />}>
          <DialogTitle>{t('recovery.dialogTitle')}</DialogTitle>
          <DialogDescription>{t('recovery.warning')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex items-center gap-2 rounded-control border border-border bg-muted p-3">
            <p className="min-w-0 flex-1 select-text break-all font-mono text-strong text-foreground" data-testid="recovery-code">{code}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void copy()} data-testid="recovery-copy">
              {copied ? <Check className="mr-1.5 h-3 w-3" aria-hidden /> : <Copy className="mr-1.5 h-3 w-3" aria-hidden />}{t(copied ? 'recovery.copied' : 'recovery.copy')}
            </Button>
          </div>
          <label className="flex items-center gap-2 text-body text-foreground">
            <input type="checkbox" className="h-4 w-4" checked={kept} onChange={(event) => setKept(event.target.checked)} data-testid="recovery-kept" />{t('recovery.kept')}
          </label>
        </DialogBody>
        <DialogFooter><Button type="button" disabled={!kept} onClick={onKept} data-testid="recovery-close">{t('common:actions.close')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
