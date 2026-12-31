import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { useDesktop } from '../../../hooks/useDesktop'
import { writeClipboardText } from '../../../lib/tauri-clipboard'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { aboutWords, otherInFull, placeWords, valueWords } from '../lib/cloud-words'
import type { ConflictView } from '../lib/types'

/** The same thing changed on two computers: one of the texts is in force, and the person may choose the other, or only read it. */
export function ConflictsCard() {
  const { t } = useTranslation('cloudProfiles')
  const conflicts = useCloud((cloud) => cloud.conflicts)
  if (!conflicts.length) return null
  return (
    <SettingsCard title={t('menu.conflicts', { count: conflicts.length })} description={t('conflicts.body')} data-testid="cloud-conflicts">
      <ul className="divide-y divide-border">{conflicts.map((conflict) => <Conflict key={conflict.id} conflict={conflict} />)}</ul>
    </SettingsCard>
  )
}

function Conflict({ conflict }: { conflict: ConflictView }) {
  const { t } = useTranslation('cloudProfiles')
  // Also when it is no longer in the cloud.
  const project = useDesktop().projects.find(({ id }) => id === conflict.projectId)
  const { busy, run } = useCloudAction()
  const { id, path, canChoose, about: { kind } } = conflict
  const settle = (keep: 'in-force' | 'other', words: string) => (
    <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void run(keep, () => cloudApi.settleConflict(id, keep))} data-testid={`conflict-keep-${keep}-${id}`}>
      {busy === keep && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{words}
    </Button>
  )
  const side = (keep: 'in-force' | 'other') => {
    const mine = (conflict.inForce === 'here') === (keep === 'in-force')
    const text = keep === 'in-force' ? valueWords(t, conflict.kept, path, kind) : canChoose ? valueWords(t, conflict.other, path, kind) : otherInFull(t, conflict)
    return (
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        <p className="text-caption text-muted-foreground">{[t(mine ? 'conflicts.fromHere' : 'conflicts.fromOther'), ...(keep === 'in-force' ? [t('conflicts.inForce')] : [])].join(' · ')}</p>
        <p className="max-h-64 w-full select-text overflow-y-auto whitespace-pre-wrap break-words text-body text-foreground" data-testid={`conflict-${keep}`}>{text}</p>
        <div className="mt-auto flex flex-wrap gap-2">
          {canChoose && settle(keep, t(keep === 'in-force' ? 'conflicts.keep' : 'conflicts.useOther'))}
          {/* What is only summed up on screen, and what will be gone once it is closed. */}
          {keep === 'other' && conflict.other !== null && (!canChoose || !path.length) && <CopyText text={otherInFull(t, conflict)} testId={`conflict-copy-${id}`} />}
        </div>
      </div>
    )
  }
  return (
    <li className="space-y-2 py-3" data-testid={`conflict-${id}`}>
      <div>
        <p className="text-label text-foreground">{aboutWords(t, conflict)}</p>
        <p className="text-caption text-muted-foreground">{[placeWords(t, conflict), project?.name].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{side('in-force')}{side('other')}</div>
      {!canChoose && <div className="flex flex-col items-start gap-1.5"><p className="text-caption text-muted-foreground">{t('conflicts.onlyRead')}</p>{settle('in-force', t('conflicts.close'))}</div>}
    </li>
  )
}

function CopyText({ text, testId }: { text: string; testId: string }) {
  const { t } = useTranslation('cloudProfiles')
  const [copied, setCopied] = useState(false)
  return (
    <Button type="button" variant="ghost" size="sm" onClick={() => void writeClipboardText(text).then(setCopied)} data-testid={testId}>
      {copied ? <Check className="mr-1.5 h-3 w-3" aria-hidden /> : <Copy className="mr-1.5 h-3 w-3" aria-hidden />}<span aria-live="polite">{t(copied ? 'conflicts.copied' : 'conflicts.copy')}</span>
    </Button>
  )
}
