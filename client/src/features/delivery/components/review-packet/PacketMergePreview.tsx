import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../../components/ui/button'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import type { DeliveryRecoveryTarget, useDeliveryRecovery } from '../../hooks/useDeliveryRecovery'
import { useMergePreview } from '../../hooks/useMergePreview'
import { MergePreviewView } from '../MergePreviewLine'

/** Review packet section with the current merge preview and recovery evidence. */
export function PacketMergePreview({ deliveryId, recovery, busy }: {
  deliveryId: string | null | undefined
  recovery: ReturnType<typeof useDeliveryRecovery>
  busy: boolean
}) {
  const { t } = useTranslation('dashboard')
  const preview = useMergePreview(deliveryId)
  const [confirming, setConfirming] = useState<DeliveryRecoveryTarget | null>(null)
  const attempt = recovery.status?.attempt
  const target = recovery.status?.target
  const files = recovery.status?.baseCommit !== preview?.baseSha ? recovery.status?.conflictFiles : null
  if (!preview && !attempt && !target && recovery.error === null) return null
  return (
    <section className="rounded-lg border border-border bg-card p-4" data-testid="packet-merge-preview" aria-labelledby="packet-merge-preview-title">
      <h2 id="packet-merge-preview-title" className="mb-2 text-sm font-medium text-foreground">{t('mergePreview.title')}</h2>
      {preview && <MergePreviewView preview={preview} detailed />}
      {!!files?.length && (
        <ul className="list-disc pl-4 text-sm text-accent-warning">
          {files.map((file) => <li key={file}><code>{file}</code></li>)}
        </ul>
      )}
      {target && (
        <Button type="button" className="mt-3" disabled={busy} onClick={() => setConfirming(target)}>
          {t('mergePreview.recovery.start')}
        </Button>
      )}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => { if (!open) setConfirming(null) }}
        title={t('mergePreview.recovery.start')}
        description={t('mergePreview.recovery.confirm')}
        confirmLabel={t('mergePreview.recovery.start')}
        confirmDisabled={busy}
        onConfirm={() => {
          if (confirming) void recovery.start(confirming)
          setConfirming(null)
        }}
      />
      <div role="status" aria-live="polite">
        {attempt && (
          <div className="mt-3 space-y-1 text-sm">
            <p>{t(`mergePreview.recovery.${attempt.phase}`)}</p>
            {attempt.failureReason && <p className="break-words text-muted-foreground">{attempt.failureReason}</p>}
            {attempt.unresolvedPaths.length > 0 && (
              <ul className="list-disc pl-4 text-muted-foreground">
                {attempt.unresolvedPaths.map((file) => <li key={file}><code>{file}</code></li>)}
              </ul>
            )}
            {attempt.verificationRunId && (
              <Link className="text-accent-info underline" to={`/jobs/${encodeURIComponent(attempt.verificationRunId)}`}>
                {t('mergePreview.recovery.log')}
              </Link>
            )}
          </div>
        )}
      </div>
      {recovery.error !== null && <p role="alert" className="mt-2 text-sm text-destructive">{recovery.error || t('mergePreview.recovery.failed')}</p>}
    </section>
  )
}
