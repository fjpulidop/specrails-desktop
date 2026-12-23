import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Laptop, Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { OverflowActions } from '../../../components/ui/overflow-actions'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { sinceWords } from '../lib/cloud-words'
import { waitingComputers } from '../lib/profile-projects'
import type { ComputerView } from '../lib/types'
import { CompareLettersDialog } from './CompareLettersDialog'
import { Letters } from './Letters'
import { NameDialog } from './NameDialog'

/** A new computer of the person asks to come in: only once both show the same letters. */
export function WaitingComputersCard() {
  const { t } = useTranslation('cloudProfiles')
  const waiting = waitingComputers(useCloud())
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
export function UntrustedComputersCard() {
  const { t } = useTranslation('cloudProfiles')
  const { untrusted, computers } = useCloud()
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  if (!untrusted.length) return null
  return (
    <SettingsCard title={t('untrusted.title')} data-testid="cloud-untrusted">
      <ul className="divide-y divide-border">
        {untrusted.map(({ id, name, why }) => (
          <li key={id} className="flex flex-col items-start gap-1.5 py-2" data-testid={`untrusted-${id}`}>
            <p className="text-label text-foreground">{name}</p>
            <p className={`text-body ${why === 'other_key' ? 'text-accent-warning' : 'text-muted-foreground'}`}>{t(`untrusted.${why}`)}</p>
            {why !== 'removed' && computers.some((computer) => computer.id === id) && (
              <Button type="button" variant="outline" size="sm" onClick={() => setRemoving({ id, name })} data-testid={`untrusted-remove-${id}`}>{t('computers.remove')}</Button>
            )}
          </li>
        ))}
      </ul>
      <RemoveComputerDialog computer={removing} onClose={() => setRemoving(null)} />
    </SettingsCard>
  )
}

function RemoveComputerDialog({ computer, onClose }: { computer: { id: string; name: string } | null; onClose: () => void }) {
  const { t } = useTranslation('cloudProfiles')
  const hasCode = useCloud((cloud) => cloud.recovery.exists)
  const { busy, run } = useCloudAction()
  return (
    <ConfirmDialog open={computer !== null} onOpenChange={onClose} busy={busy !== null} title={t('computers.removeTitle', { computer: computer?.name ?? '' })} description={[t('computers.removeBody'), ...(hasCode ? [t('computers.removeCode')] : [])].join(' ')} confirmLabel={t('computers.remove')}
      onConfirm={async () => { await run('remove', () => cloudApi.removeComputer(computer!.id)); onClose() }} testId="remove-computer-dialog" confirmTestId="remove-computer-confirm" />
  )
}

/** The person's computers that can open the profiles. */
export function ComputersCard() {
  const { t } = useTranslation('cloudProfiles')
  const { computers } = useCloud()
  const { busy, run } = useCloudAction()
  const [renaming, setRenaming] = useState<ComputerView | null>(null)
  const [removing, setRemoving] = useState<ComputerView | null>(null)
  const [comparing, setComparing] = useState<string | null>(null), compared = computers.find(({ id }) => id === comparing)
  const inside = computers.filter(({ state }) => state === 'approved')
  // Without a connection since the start, not even this one is known.
  if (!inside.length) return null
  return (
    <SettingsCard title={t('computers.title')} data-testid="cloud-computers">
      <ul className="divide-y divide-border">
        {inside.map((computer) => (
          <li key={computer.id} className="flex items-center gap-2 py-2" data-testid={`computer-${computer.id}`}>
            <Laptop className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-label text-foreground">{computer.name}</p>
              <p className="text-caption text-muted-foreground">{computer.here ? t('computers.here') : [t('computers.lastSeen', { when: sinceWords(computer.lastSeenAt) }), computer.compared && t('orders.compare.compared')].filter(Boolean).join(' · ')}</p>
            </div>
            {/* This one leaves by signing out. */}
            <OverflowActions label={t('computers.actions', { computer: computer.name })} disabled={busy !== null} testId={`computer-more-${computer.id}`} items={[
              { id: 'rename', label: t('rename'), onSelect: () => setRenaming(computer), testId: `computer-rename-${computer.id}` },
              ...(!computer.here && !computer.compared && computer.compare ? [{ id: 'compare', label: t('orders.compare.action'), onSelect: () => setComparing(computer.id), testId: `computer-compare-${computer.id}` }] : []),
              ...(computer.here ? [] : [{ id: 'remove', label: t('computers.remove'), destructive: true, onSelect: () => setRemoving(computer), testId: `computer-remove-${computer.id}` }]),
            ]} />
          </li>
        ))}
      </ul>
      {renaming && <NameDialog open onOpenChange={() => setRenaming(null)} title={t('computers.renameTitle')} label={t('computers.name')} initial={renaming.name} confirmLabel={t('common:actions.save')} busy={busy !== null}
        onSubmit={(name) => void run('rename', () => cloudApi.renameComputer(renaming.id, name)).then((done) => { if (done) setRenaming(null) })} />}
      <RemoveComputerDialog computer={removing} onClose={() => setRemoving(null)} />
      {compared && <CompareLettersDialog computer={compared} onClose={() => setComparing(null)} />}
    </SettingsCard>
  )
}
