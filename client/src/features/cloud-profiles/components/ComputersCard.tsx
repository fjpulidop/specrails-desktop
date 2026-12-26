import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { waitingComputers } from '../lib/profile-projects'
import type { ComputerView, Named } from '../lib/types'
import { CompareLettersDialog } from './CompareLettersDialog'
import { InsideList } from './InsideList'
import { Letters } from './Letters'

/** A new computer of the person asks to come in: only once both show the same letters. */
export function WaitingComputersCard() {
  const { t } = useTranslation('cloudProfiles')
  const waiting = waitingComputers(useCloud()).filter(({ phone }) => !phone)
  const { busy, run } = useCloudAction()
  if (!waiting.length) return null
  return (
    <SettingsCard title={t('waiting.title')} description={t('waiting.body')} data-testid="cloud-waiting">
      <ul className="divide-y divide-border">
        {waiting.map((computer) => (
          <li key={computer.id} className="space-y-1.5 py-2" data-testid={`waiting-${computer.id}`}>
            <p className="text-label text-foreground">{computer.name}</p>
            {computer.letters ? <Letters letters={computer.letters} /> : null}
            <p className="text-caption text-muted-foreground">{computer.letters ? t('entry.compare', { computer: computer.name }) : t('waiting.noLetters')}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={!computer.letters || busy !== null} onClick={() => void run(`let-in:${computer.id}`, () => cloudApi.letIn(computer.id, computer.letters!))} data-testid={`let-in-${computer.id}`}>
                {busy === `let-in:${computer.id}` && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}{t('waiting.letIn')}
              </Button>
              <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void run(`refuse:${computer.id}`, () => cloudApi.removeComputer(computer.id))} data-testid={`refuse-${computer.id}`}>{t('waiting.refuse')}</Button>
            </div>
          </li>
        ))}
      </ul>
    </SettingsCard>
  )
}

/** Computers of the account that this one gives nothing to, and what to do about each, if anything. */
export function UntrustedComputersCard({ onRemove }: { onRemove: (computer: Named) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const { untrusted, computers } = useCloud()
  const [comparing, setComparing] = useState<ComputerView | null>(null)
  if (!untrusted.length) return null
  return (
    <SettingsCard title={t('untrusted.title')} data-testid="cloud-untrusted">
      <ul className="divide-y divide-border">
        {untrusted.map(({ id, name, why }) => { const known = computers.find((computer) => computer.id === id); return (
          <li key={id} className="flex flex-col items-start gap-1.5 py-2" data-testid={`untrusted-${id}`}>
            <p className="text-label text-foreground">{name}</p>
            <p className={`text-body ${why === 'other_key' ? 'text-accent-warning' : 'text-muted-foreground'}`}>{t(`untrusted.${why}`)}</p>
            {why !== 'removed' && known && (
              <div className="flex flex-wrap gap-2">
                {why === 'unknown' && known.compare && <Button type="button" variant="outline" size="sm" onClick={() => setComparing(known)} data-testid={`untrusted-compare-${id}`}>{t('compare.action')}</Button>}
                <Button type="button" variant="outline" size="sm" onClick={() => onRemove({ id, name })} data-testid={`untrusted-remove-${id}`}>{t('computers.remove')}</Button>
              </div>
            )}
          </li>
        ) })}
      </ul>
      {comparing && <CompareLettersDialog computer={comparing} onClose={() => setComparing(null)} />}
    </SettingsCard>
  )
}

/** The person's computers that can open the profiles. */
export function ComputersCard({ onRemove }: { onRemove: (computer: Named) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const inside = useCloud((cloud) => cloud.computers).filter(({ state, phone }) => state === 'approved' && !phone)
  // Without a connection since the start, not even this one is known.
  if (!inside.length) return null
  return <SettingsCard title={t('computers.title')} data-testid="cloud-computers"><InsideList all={inside} onRemove={onRemove} /></SettingsCard>
}
