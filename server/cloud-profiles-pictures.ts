/** The pictures of the missions, as the phones of the person ask for them (`runtime/pictures.ts` of server/modules/cloud-profiles): the attachments that the app keeps. */
import fs from 'fs'
import { sniffImageMimeType, type AttachmentManager } from './attachment-manager'
import type { DbInstance } from './db'
import { reducePicture } from './modules/cloud-profiles/adapters/picture-reducer'
import type { PictureFiles } from './modules/cloud-profiles/runtime/pictures-ports'

/** The one opened is held in memory whole. */
const MOST_BYTES = 40 * 1024 * 1024

export function createPictureFiles(db: DbInstance, attachments: Pick<AttachmentManager, 'getAgentMeta' | 'getAgentFilePath' | 'uploadAgent'>, reduce = reducePicture): PictureFiles {
  return {
    async find(mission, { message, name, nth }) {
      const row = db.prepare('SELECT attachment_ids AS ids FROM agent_messages WHERE id = ? AND conversation_id = ?').get(message, mission) as { ids: string | null } | undefined
      let ids: unknown = []
      try { ids = JSON.parse(row?.ids ?? '[]') } catch { /* it has none */ }
      const all = (Array.isArray(ids) ? ids : []).flatMap(id => { try { return attachments.getAgentMeta(mission, String(id)) ?? [] } catch { return [] } })
      const file = all.find(({ writtenAs }) => writtenAs === name) ?? all.filter(({ filename, writtenAs }) => !writtenAs && filename === name)[nth]
      const path = file && attachments.getAgentFilePath(mission, file.id)
      if (!path || file.size > MOST_BYTES) return null
      const content = await fs.promises.readFile(path).catch(() => null), type = content && sniffImageMimeType(content)
      return type ? { type, content } : null
    },
    reduce,
    async keep(mission, { name, content }) {
      const buffer = Buffer.from(content), mimetype = sniffImageMimeType(buffer)
      if (!mimetype) throw new Error(`${name} is not a picture.`)
      return (await attachments.uploadAgent({ conversationId: mission, file: { originalname: `${name.replace(/\.[^.]*$/, '') || 'picture'}.${mimetype.slice('image/'.length).replace('jpeg', 'jpg')}`, mimetype, size: buffer.length, buffer } })).id
    },
  }
}
