import { describe, expect, it } from 'vitest'
import { PICTURE_BYTES } from './encryption'
import { readAsk, readPictures, writeAsk, writePictures, type Picture, type PictureAsk } from './pictures'

const id = '11111111-1111-4111-8111-111111111111'
const ask: PictureAsk = { v: 1, at: 5, profile: id, project: id, mission: id, size: 'small', pictures: [{ message: 'm1', name: 'captura ñ.png', nth: 0 }] }
const some = (bytes: number, fill = 7): Uint8Array => new Uint8Array(bytes).fill(fill)

describe('what a phone asks for', () => {
  it('is read as it was written, and nothing else is', () => {
    expect(readAsk(writeAsk(ask))).toEqual(ask)
    for (const wrong of [{ ...ask, v: 2 }, { ...ask, path: '/etc' }, { ...ask, mission: '../x' }, { ...ask, pictures: [] }, { ...ask, pictures: Array(13).fill(ask.pictures[0]) }, { ...ask, size: 'original' }, null]) expect(readAsk(new TextEncoder().encode(JSON.stringify(wrong)))).toBeNull()
    expect(readAsk(some(4, 255))).toBeNull()
  })
})

describe('what a computer gives', () => {
  it('has each one in its place, also those that it does not have', () => {
    const pictures: Picture[] = [{ type: 'image/jpeg', content: some(3, 1) }, { why: 'not_there' }, { type: 'image/webp', content: some(5, 2) }], written = writePictures(pictures)
    expect(readPictures(written)).toEqual(pictures)
    // From the middle of something larger, as it comes when it is opened.
    expect(readPictures(new Uint8Array([9, ...written, 9]).subarray(1, 1 + written.length))).toEqual(pictures)
  })
  it('never is more than what fits', () => {
    const written = writePictures([{ type: 'image/png', content: some(700_000) }, { type: 'image/png', content: some(700_000) }, { type: 'image/png', content: some(10) }])
    expect(written.length).toBeLessThanOrEqual(PICTURE_BYTES)
    expect(readPictures(written)!.map(one => 'why' in one ? one.why : one.content.length)).toEqual([700_000, 'too_large', 10])
  })
  it('is refused when it is cut, longer or of another kind', () => {
    const written = writePictures([{ type: 'image/png', content: some(10) }])
    for (const wrong of [written.subarray(0, 3), written.subarray(0, -1), new Uint8Array([...written, 0]), some(20, 255)]) expect(readPictures(wrong)).toBeNull()
    const html = new TextEncoder().encode(JSON.stringify({ v: 1, pictures: [{ type: 'image/svg+xml', bytes: 1 }] }))
    expect(readPictures(new Uint8Array([0, 0, 0, html.length, ...html, 1]))).toBeNull()
  })
})
