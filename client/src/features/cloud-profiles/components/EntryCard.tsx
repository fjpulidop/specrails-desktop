import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { Letters } from './Letters'

/** Signed in on a new computer: another one lets it in, once both show the same letters, or the recovery code does (`onEntered`). */
export function EntryCard({ onEntered }: { onEntered: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const id = useId()
  const { approvers, recovery } = useCloud()
  const { busy, run } = useCloudAction()
  const [code, setCode] = useState('')
  return (
    <SettingsCard title={t('entry.title')} description={t('entry.body')} data-testid="cloud-entry">
      {approvers.length ? (
        <ul className="divide-y divide-border">
          {approvers.map((computer) => (
            <li key={computer.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2" data-testid={`approver-${computer.id}`}>
              <div className="min-w-[12rem] flex-1">
                <p className="text-label text-foreground">{computer.name}</p>
                <Letters letters={computer.letters} />
                <p className="text-caption text-muted-foreground">{t(computer.confirmed ? 'entry.confirmed' : 'entry.compare', { computer: computer.name })}</p>
              </div>
              {computer.confirmed
                ? <Check className="h-4 w-4 shrink-0 text-accent-success" aria-hidden />
                : <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void run(`confirm:${computer.id}`, () => cloudApi.confirmLetters(computer.id, computer.letters))} data-testid={`approver-same-${computer.id}`}>
                    {busy === `confirm:${computer.id}` && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('entry.same')}
                  </Button>}
            </li>
          ))}
        </ul>
      ) : <p className="text-body text-foreground">{t('entry.nobody')}</p>}
      <p className="text-body text-muted-foreground">{t('entry.meanwhile')}</p>
      {!recovery.exists && <p className="text-caption text-muted-foreground" data-testid="entry-no-code">{t('entry.noCode')}</p>}
      {recovery.exists && (
        <form className="space-y-1.5 border-t border-border pt-3" onSubmit={(event) => { event.preventDefault(); if (code.trim()) void run('recovery', () => cloudApi.useRecoveryCode(code.trim())).then((done) => { if (done) onEntered() }) }}>
          <label htmlFor={id} className="text-label text-foreground">{t('entry.recovery')}</label>
          <p className="text-caption text-muted-foreground">{t('entry.recoveryHint')}</p>
          <div className="flex gap-2">
            <Input id={id} value={code} autoComplete="off" spellCheck={false} disabled={busy !== null} onChange={(event) => setCode(event.target.value)} className="font-mono" data-testid="recovery-use-code" />
            <Button type="submit" variant="outline" disabled={!code.trim() || busy !== null} data-testid="recovery-use">
              {busy === 'recovery' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('entry.recoveryUse')}
            </Button>
          </div>
        </form>
      )}
    </SettingsCard>
  )
}
