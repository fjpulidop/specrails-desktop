// What a Spec said after one of its changes, next to what it says now, and having it back:
// the server says what would come out before anything is written, and does only what was shown.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { RailTrack } from '../../../../components/brand/RailTrack'
import { Button } from '../../../../components/ui/button'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../../components/ui/dialog'
import { LoadError } from '../../../../components/ui/load-error'
import { absoluteTime } from '../../../../lib/relative-time'
import { differingFields, type BringBackPreview, type HistoryLine } from '../../lib/spec-history'
import { SpecRefusal, specApi } from '../../lib/spec-record-api'
import { useBuildableRepositories } from './SpecRepositories'
import { useSpecAction } from './spec-actions'
import { changeWords, fieldsWords, isBringBackRefusal, refusedWords, versionWords } from './spec-history-words'

export function SpecVersionDialog({ projectId, specId, line, caption, readOnly, onClose, onChanged }: { projectId: string; specId: number; line: HistoryLine; caption: string; readOnly: boolean; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation('specPanel')
  // A new Intent out of that version, instead of having it back in this Spec.
  const [asNew, setAsNew] = useState(false)
  const [preview, setPreview] = useState<BringBackPreview | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [forgetting, setForgetting] = useState(false)
  const repositories = useBuildableRepositories(projectId), nameOf = (id: string): string => repositories.find((repository) => repository.id === id)?.name ?? id
  const turn = useRef(0), over = useRef(false)

  const load = useCallback((): void => {
    const mine = ++turn.current
    setPreview(null); setFailed(null)
    specApi.version(projectId, specId, line.id, asNew).then((read) => { if (mine === turn.current) setPreview(read) },
      (error: unknown) => { if (mine === turn.current) setFailed(error instanceof SpecRefusal && isBringBackRefusal(error.code) ? t(`history.refused.${error.code}`) : t('history.failed')) })
  }, [projectId, specId, line.id, asNew, t])
  useEffect(() => { load(); return () => { turn.current++ } }, [load])
  // Refused or not, the Spec may not be what was compared any more.
  const { busy, run } = useSpecAction(() => { onChanged(); if (over.current) onClose(); else load() })

  const bringBack = (): void => void run('bring-back', async () => {
    const { way, id } = await specApi.bringBack(projectId, specId, line.id, preview!.expect, asNew)
    over.current = true
    toast.success(way === 'new' ? t('history.made', { id }) : t('history.done'))
  })
  const forget = (): void => void run('forget-version', async () => { await specApi.forgetVersion(projectId, specId, line.id); over.current = true })

  const fields = preview ? differingFields(preview.version, preview.now) : [], makesNew = preview?.way === 'new'
  // Said once: that nothing differs is already why it cannot come back.
  const refused = preview && (fields.length || preview.refused?.code !== 'nothing-to-bring-back') ? refusedWords(t, preview) : ''
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent size="wide" data-testid="spec-version-dialog">
        <DialogHeader>
          <DialogTitle>{t('history.title', { when: absoluteTime(line.at) })}</DialogTitle>
          <DialogDescription>{[changeWords(t, line), caption].filter(Boolean).join(' · ')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4 py-3">
          {failed && <LoadError message={failed} onRetry={load} className="w-full" />}
          {!preview && !failed && <RailTrack running className="w-16" aria-label={t('loading')} />}
          {preview && !fields.length && <p className="text-body text-foreground" data-testid="spec-version-same">{t('history.same')}</p>}
          {preview && fields.length > 0 && (
            <dl className="divide-y divide-border">
              {fields.map((field) => (
                <div key={field} className="space-y-1.5 py-3 first:pt-0" data-testid="spec-version-field" data-field={field}>
                  <dt className="text-label text-foreground">{fieldsWords(t, [field])}</dt>
                  <dd className="grid gap-4 sm:grid-cols-2">
                    {([['then', preview.version], ['now', preview.now]] as const).map(([when, said]) => (
                      <div key={when} className="min-w-0">
                        <p className="text-caption text-muted-foreground">{t(`history.${when}`)}</p>
                        <p className="max-h-64 select-text overflow-y-auto whitespace-pre-wrap break-words text-body text-foreground" data-testid={`spec-version-${when}`}>{versionWords(t, said, field, nameOf)}</p>
                      </div>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {preview && !readOnly && (refused
            ? <p className="text-body text-foreground" data-testid="spec-version-refused">{refused}</p>
            : (fields.length > 0 || makesNew) && (
              <div className="space-y-1 text-body text-muted-foreground" data-testid="spec-version-way" data-way={preview.way}>
                <p>{t(`history.way.${preview.way}`)}</p>
                {preview.stays.length > 0 && <p>{t('history.stays', { fields: fieldsWords(t, preview.stays) })}</p>}
                {preview.jira.length > 0 && <p>{t('history.jira', { fields: fieldsWords(t, preview.jira) })}</p>}
              </div>
            ))}
        </DialogBody>
        {preview && !readOnly && (
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setForgetting(true)} data-testid="spec-version-forget" className="sm:mr-auto">{t('history.forget.action')}</Button>
            {!makesNew && <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setAsNew(true)} data-testid="spec-version-new">{t('history.newInstead')}</Button>}
            {(!line.current || makesNew) && (
              <Button type="button" disabled={busy !== null || !!preview.refused} onClick={bringBack} data-testid="spec-version-bring-back">
                {busy === 'bring-back' && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t(makesNew ? 'history.makeNew' : 'history.bringBack')}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
      <ConfirmDialog open={forgetting} onOpenChange={setForgetting} title={t('history.forget.title')} description={t('history.forget.body')} confirmLabel={t('history.forget.action')}
        onConfirm={() => { setForgetting(false); forget() }} testId="spec-version-forget-confirm" confirmTestId="spec-version-forget-yes" />
    </Dialog>
  )
}
