import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2, Undo2 } from 'lucide-react'
import { notStartedWords } from '../../lib/refusal-words'
import type { SpecRecord } from '../../lib/spec-record'

/** What there is to say of the moment they agreed: in which words, when it was talking, and why its building could not start. `solved`: that stands in the way no more. */
export function Agreed({ record, solved = false }: { record: SpecRecord; solved?: boolean }) {
  const { t } = useTranslation('specPanel')
  // "Save it for later" says nothing of the building they asked for afterwards.
  const isOver = record.agreed?.then === 'save' && record.state !== 'saved'
  const said = record.agreed?.via === 'words' && !isOver ? record.agreed.said?.text : undefined
  return (
    <>
      {said && <p className="mt-1 break-words text-body text-muted-foreground" data-testid="spec-agreed-words">{t('card.youSaid', { words: said })}</p>}
      {record.state === 'saved' && record.notStarted && !solved && (
        <p role="status" className="mt-1 flex items-start gap-1.5 break-words text-body text-foreground" data-testid="spec-not-started"><AlertTriangle className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent-warning" aria-hidden />{t('card.notStarted', { reason: notStartedWords(t, record.notStarted) })}</p>
      )}
    </>
  )
}

/** Takes it back, for as long as nothing is built. `busy`: what is being done where it is shown. */
export function UndoButton({ busy, testId, onClick }: { busy: string | null; testId: string; onClick: () => void }) {
  const { t } = useTranslation('specPanel')
  const Icon = busy === 'undo' ? Loader2 : Undo2
  return (
    <button type="button" disabled={busy !== null} data-testid={testId} onClick={onClick} className="inline-flex h-6 shrink-0 items-center gap-1 rounded-control px-1.5 text-label text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50">
      <Icon className={busy === 'undo' ? 'h-3 w-3 animate-spin' : 'h-3 w-3'} aria-hidden />{t('card.undo')}
    </button>
  )
}
