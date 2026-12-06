import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Paperclip, X } from 'lucide-react'
import { fetchAgentAttachmentBlob, type AgentAttachment } from '../lib/agent-api'
import { formatBytes, isImageAttachment } from '../lib/attachment-display'
import { LiveDot } from '../../../components/ui/live-dot'
import { MediaLightbox } from '../../chat/components/AttachmentPreviewLightbox'

/**
 * Composer attachment chip. Images (uploads AND browser captures) render as a
 * real THUMBNAIL — the visual confirmation that the capture landed — with a
 * hover remove button; other files keep the compact paperclip pill. The
 * preview blob is fetched through the authenticated API (same pattern as the
 * message lightbox — a plain <img src> would bypass auth) and its object URL
 * is revoked on unmount. Clicking the thumbnail opens that same preview full
 * size in the app's media viewer, as an image in a sent message does.
 */
export function AgentComposerAttachmentChip({
  conversationId,
  attachment,
  removeLabel,
  onRemove,
}: {
  /** Attachments always belong to a real conversation; null only in exotic
   *  draft states — those fall back to the pill (no fetchable preview). */
  conversationId: string | null
  attachment: AgentAttachment
  removeLabel: string
  onRemove: () => void
}) {
  const { t } = useTranslation('agent')
  const image = isImageAttachment(attachment) && conversationId !== null
  const [viewing, setViewing] = useState(false)
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!image || !conversationId) return
    let disposed = false
    let url: string | null = null
    fetchAgentAttachmentBlob(conversationId, attachment.id)
      .then((blob) => {
        if (disposed) return
        url = URL.createObjectURL(blob)
        setObjectUrl(url)
      })
      .catch(() => {
        if (!disposed) setFailed(true)
      })
    return () => {
      disposed = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [image, conversationId, attachment.id])

  if (image && !failed) {
    return (
      <span
        className="group relative inline-flex h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-surface/70"
        title={attachment.filename}
        data-testid="composer-attachment-thumb"
      >
        {objectUrl ? (
          <button
            type="button"
            onClick={() => setViewing(true)}
            aria-label={t('attachment.openPreview', { name: attachment.filename })}
            className="h-full w-full cursor-zoom-in rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-primary"
          >
            <img src={objectUrl} alt={attachment.filename} className="h-full w-full object-cover" />
          </button>
        ) : (
          <span className="flex h-full w-full items-center justify-center">
            <LiveDot tone="muted" size="sm" aria-hidden />
          </span>
        )}
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel}
          title={removeLabel}
          className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-background/80 text-foreground opacity-0 transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary group-hover:opacity-100"
        >
          <X className="h-3 w-3" />
        </button>
        {viewing && (
          <MediaLightbox
            open
            onClose={() => setViewing(false)}
            filename={attachment.filename}
            subtitle={formatBytes(attachment.size) || attachment.mimeType}
            src={objectUrl}
            mimeType={attachment.mimeType.startsWith('image/') ? attachment.mimeType : 'image/*'}
          />
        )}
      </span>
    )
  }

  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-surface/70 px-2 py-0.5 text-caption text-foreground"
      data-testid="composer-attachment-pill"
    >
      <Paperclip className="h-3 w-3 text-accent-primary" />
      <span className="max-w-[160px] truncate">{attachment.filename}</span>
      <button type="button" onClick={onRemove} aria-label={removeLabel} title={removeLabel} className="-my-1 -mr-1 flex h-6 w-6 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary">
        <X className="h-3 w-3" />
      </button>
    </span>
  )
}
