import { getApiBase } from './api'
import i18n from './i18n'
import type { Attachment } from '../types'

export async function deleteAttachment(ticketKey: string | number, attachmentId: string): Promise<void> {
  const res = await fetch(`${getApiBase()}/tickets/${ticketKey}/attachments/${attachmentId}`, { method: 'DELETE' })
  if (!res.ok && res.status !== 404) {
    throw new Error(i18n.t('attachments:errors.deleteFailed', { status: res.status }))
  }
}

export async function listAttachments(ticketKey: string | number): Promise<Attachment[]> {
  const res = await fetch(`${getApiBase()}/tickets/${ticketKey}/attachments`)
  if (!res.ok) throw new Error(i18n.t('attachments:errors.listFailed', { status: res.status }))
  const data = (await res.json()) as { attachments: Attachment[] }
  return data.attachments
}

export function attachmentFileUrl(ticketKey: string | number, attachmentId: string): string {
  return `${getApiBase()}/tickets/${ticketKey}/attachments/${attachmentId}`
}

export async function fetchAttachmentBlob(ticketKey: string | number, attachmentId: string): Promise<Blob> {
  const res = await fetch(attachmentFileUrl(ticketKey, attachmentId))
  if (!res.ok) throw new Error(i18n.t('attachments:errors.fetchFailed', { status: res.status }))
  return res.blob()
}

// Accept images by file extension even when the browser reports an empty or
// non-canonical MIME (e.g. Windows reporting a PNG as `image/x-png`, or some
// drag sources providing an empty `file.type`). This mirrors the server's
// normalizeUploadedMimeType fallback so the client never blocks a file the
// server would accept — the root cause of "won't let me add .png".

