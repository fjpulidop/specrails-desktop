import type { AgentAttachment } from './agent-api'

/** An attachment the app previews as a picture (by type, or by extension when the type is generic). */
export function isImageAttachment(attachment: Pick<AgentAttachment, 'mimeType' | 'filename'>): boolean {
  return attachment.mimeType.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(attachment.filename)
}

/** Size under an attachment's name in the viewer ("2.7 MB"); empty when unknown. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
