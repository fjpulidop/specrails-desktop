import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../api', () => ({ getApiBase: () => '/api/projects/proj-1' }))

import { attachmentFileUrl, deleteAttachment, fetchAttachmentBlob, listAttachments } from '../attachments'

describe('attachments lib', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })


  describe('deleteAttachment', () => {
    it('DELETEs the attachment endpoint', async () => {
      ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: true, status: 204 })
      await deleteAttachment('1', 'att-1')
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/projects/proj-1/tickets/1/attachments/att-1',
        expect.objectContaining({ method: 'DELETE' }),
      )
    })

    it('ignores 404 responses', async () => {
      ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, status: 404 })
      await expect(deleteAttachment('1', 'att-1')).resolves.toBeUndefined()
    })

    it('throws for non-404 errors', async () => {
      ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, status: 500 })
      await expect(deleteAttachment('1', 'att-1')).rejects.toThrow('Delete failed (500)')
    })
  })


  describe('listAttachments', () => {
    it('GETs the attachments list', async () => {
      const atts = [{ id: 'a1', filename: 'x.txt', storedName: 'u-x.txt', mimeType: 'text/plain', size: 5, addedAt: '' }]
      ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        json: async () => ({ attachments: atts }),
      })
      const result = await listAttachments('1')
      expect(result).toEqual(atts)
    })

    it('throws on error', async () => {
      ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, status: 500 })
      await expect(listAttachments('1')).rejects.toThrow('List failed (500)')
    })
  })

  describe('attachmentFileUrl', () => {
    it('returns the authenticated attachment endpoint URL', () => {
      const url = attachmentFileUrl('1', 'att-1')
      expect(url).toBe('/api/projects/proj-1/tickets/1/attachments/att-1')
    })
  })

  describe('fetchAttachmentBlob', () => {
    it('fetches an attachment as a blob', async () => {
      const blob = new Blob(['hello'], { type: 'text/plain' })
      ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        blob: async () => blob,
      })
      await expect(fetchAttachmentBlob('1', 'att-1')).resolves.toBe(blob)
      expect(global.fetch).toHaveBeenCalledWith('/api/projects/proj-1/tickets/1/attachments/att-1')
    })

    it('throws on non-ok attachment fetch', async () => {
      ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, status: 401 })
      await expect(fetchAttachmentBlob('1', 'att-1')).rejects.toThrow('Fetch failed (401)')
    })
  })

})
