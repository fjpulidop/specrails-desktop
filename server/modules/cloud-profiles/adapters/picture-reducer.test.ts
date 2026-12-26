import { describe, expect, it } from 'vitest'
import { reducePicture } from './picture-reducer'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { jpegjs, PNG } = require('playwright-core/lib/utilsBundle')
/** Red on the left and blue on the right; the bottom half cannot be seen when `isClear`. */
function drawn(width: number, height: number, isClear = false): { width: number; height: number; data: Buffer } {
  const data = Buffer.alloc(width * height * 4)
  for (let at = 0; at < width * height; at++) data.set([at % width < width / 2 ? 255 : 0, 0, at % width < width / 2 ? 0 : 255, isClear && at >= width * height / 2 ? 0 : 255], at * 4)
  return { width, height, data }
}
const png = (...how: Parameters<typeof drawn>): Buffer => { const { width, height, data } = drawn(...how), one = new PNG({ width, height }); one.data = data; return PNG.sync.write(one) }
/** As a phone writes it: the camera was held on its side, and it says where. */
function photo(width: number, height: number, turned: number, little = true): Buffer {
  const plain: Buffer = jpegjs.encode(drawn(width, height), 90).data, exif = Buffer.alloc(26)
  exif.write(little ? 'II' : 'MM', 0, 'latin1')
  const u16 = (value: number, at: number) => little ? exif.writeUInt16LE(value, at) : exif.writeUInt16BE(value, at), u32 = (value: number, at: number) => little ? exif.writeUInt32LE(value, at) : exif.writeUInt32BE(value, at)
  u16(42, 2); u32(8, 4); u16(1, 8); u16(0x0112, 10); u16(3, 12); u32(1, 14); u16(turned, 18)
  const said = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exif, Buffer.from('GPS 40.4 -3.7')]), head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(said.length + 2, 2)
  return Buffer.concat([plain.subarray(0, 2), head, said, plain.subarray(2)])
}
async function reduced(type: string, content: Buffer, size: 'small' | 'large' = 'small') {
  const made = await reducePicture({ type, content }, size)
  if (!made) return null
  expect(made.type).toBe('image/jpeg')
  const { width, height, data } = jpegjs.decode(Buffer.from(made.content), { useTArray: true })
  const at = (x: number, y: number): string => { const from = (Math.floor(y * (height - 1)) * width + Math.floor(x * (width - 1))) * 4, [r, g, b] = data.subarray(from, from + 3); return r > 200 && g > 200 && b > 200 ? 'white' : r > b ? 'red' : 'blue' }
  return { size: [width, height], at, content: Buffer.from(made.content) }
}

describe('a smaller picture', () => {
  it('keeps its shape, up to the size that was asked for, and is never made larger', async () => {
    expect((await reduced('image/png', png(720, 400)))!.size).toEqual([360, 200])
    expect((await reduced('image/png', png(2000, 1000), 'large'))!.size).toEqual([1600, 800])
    const own = (await reduced('image/png', png(90, 60)))!
    expect([own.size, own.at(0, 0), own.at(1, 1)]).toEqual([[90, 60], 'red', 'blue'])
  })
  it('is on white where it could be seen through', async () => {
    const { at } = (await reduced('image/png', png(400, 400, true)))!
    expect([at(0, 0), at(0, 1), at(1, 1)]).toEqual(['red', 'white', 'white'])
  })
  it('has the photo the right way up, and nothing of where it was taken', async () => {
    const seen = async (turned: number, little?: boolean) => { const { size, at, content } = (await reduced('image/jpeg', photo(720, 360, turned, little)))!; expect(content.includes('GPS')).toBe(false); return [size, at(0, 0), at(1, 0), at(0, 1)] }
    expect(await seen(1)).toEqual([[360, 180], 'red', 'blue', 'red'])
    expect(await seen(3)).toEqual([[360, 180], 'blue', 'red', 'blue'])
    expect(await seen(6)).toEqual([[180, 360], 'red', 'red', 'blue'])
    expect(await seen(8, false)).toEqual([[180, 360], 'blue', 'blue', 'red'])
  })
  it('is none when it does not open, and the app goes on', async () => {
    expect(await reduced('image/webp', Buffer.from('RIFF'))).toBeNull()
    for (const type of ['image/png', 'image/jpeg']) expect(await reduced(type, Buffer.alloc(100, 1))).toBeNull()
    const huge = png(10, 10); huge.writeUInt32BE(100_000, 16); huge.writeUInt32BE(100_000, 20)
    expect(await reduced('image/png', huge)).toBeNull()
  })
})
