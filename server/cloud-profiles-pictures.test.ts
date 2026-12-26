import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AttachmentManager } from './attachment-manager'
import { createPictureFiles } from './cloud-profiles-pictures'
import type { DbInstance } from './db'

const MISSION = '33333333-3333-4333-8333-333333333333', PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(30)])
let home: string, attachments: AttachmentManager
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'pictures-')); attachments = new AttachmentManager(home) })
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }) })
const of = (rows: Record<string, unknown>) => createPictureFiles({ prepare: () => ({ get: (message: string, mission: string) => mission === MISSION && message in rows ? { ids: rows[message] } : undefined }) } as unknown as DbInstance, attachments, async () => null)
const upload = async (originalname: string, buffer = PNG, mimetype = 'image/png'): Promise<string> => (await attachments.uploadAgent({ conversationId: MISSION, file: { originalname, mimetype, size: buffer.length, buffer } })).id

describe('the pictures of a mission on this computer', () => {
  it('are found by their message and their name, or by how the text shows them', async () => {
    const one = await upload('a.png', Buffer.concat([PNG, Buffer.from('1')])), two = await upload('a.png', Buffer.concat([PNG, Buffer.from('2')])), shown = path.join(home, 'shown.png')
    fs.writeFileSync(shown, PNG)
    const written = attachments.importAgentGeneratedImage(MISSION, shown, './out/shown.png')!.id, notes = await upload('notes.txt', Buffer.from('hi'), 'text/plain')
    const files = of({ m1: JSON.stringify([one, written, two, notes, 'gone']), m2: null, m3: '{' }), last = async (name: string, nth = 0, message = 'm1') => { const file = await files.find(MISSION, { message, name, nth }); return file && [file.type, String.fromCharCode(file.content.at(-1)!)] }
    expect([await last('a.png'), await last('a.png', 1), await last('a.png', 2)]).toEqual([['image/png', '1'], ['image/png', '2'], null])
    expect((await last('./out/shown.png'))![0]).toBe('image/png')
    for (const name of ['shown.png', 'notes.txt', '../a.png']) expect(await last(name)).toBeNull()
    for (const message of ['m2', 'm3', 'm4']) expect(await last('a.png', 0, message)).toBeNull()
  })
  it('are kept as what they are, whatever their name says', async () => {
    const files = of({}), id = await files.keep(MISSION, { name: 'IMG_1.heic', content: PNG })
    expect(attachments.getAgentMeta(MISSION, id)).toMatchObject({ filename: 'IMG_1.png', mimeType: 'image/png', size: PNG.length })
    await expect(files.keep(MISSION, { name: 'x.png', content: Buffer.from('<svg/>') })).rejects.toThrow('not a picture')
  })
})
