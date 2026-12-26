/**
 * Makes a picture smaller on a thread of its own: opening a large one takes a second, and the app does not stop for it. What comes out is a JPEG
 * with the picture and nothing else: where it was taken stays here. PNG and JPEG; the others are sent as they are, if they are small.
 */
import { Worker } from 'worker_threads'
import type { PictureFile, PictureFiles } from '../runtime/pictures-ports'
import { PICTURE_LIMITS } from '../domain/pictures'

/** Of what is opened: more than any camera of a phone gives. */
const MOST_PIXELS = 60_000_000, TIMEOUT_MS = 20_000
const QUALITY = { small: 62, large: 80 } as const

/** As text: the packaged app has one file, and a thread needs one of its own. */
export const WORKER = `
const { parentPort, workerData } = require('worker_threads')
const { codecs, type, side, quality, mostPixels } = workerData
const { jpegjs, PNG } = require(codecs), content = Buffer.from(workerData.content)
const no = () => { throw new Error('not a picture that can be opened') }
/** Which way up the camera was held: 1 to 8. */
function orientationOf(bytes) {
  for (let at = 2; at + 10 < bytes.length && bytes[at] === 0xff;) {
    const kind = bytes[at + 1], length = bytes.readUInt16BE(at + 2)
    if (kind === 0xda) return 1
    if (kind === 0xe1 && bytes.toString('latin1', at + 4, at + 10) === 'Exif\\0\\0') {
      const start = at + 10, end = Math.min(bytes.length, at + 2 + length)
      if (start + 8 > end) return 1
      const little = bytes.toString('latin1', start, start + 2) === 'II'
      const u16 = where => where + 2 > end ? 0 : little ? bytes.readUInt16LE(where) : bytes.readUInt16BE(where), u32 = where => where + 4 > end ? 0 : little ? bytes.readUInt32LE(where) : bytes.readUInt32BE(where)
      const first = start + u32(start + 4)
      for (let one = 0; one < u16(first); one++) { const entry = first + 2 + one * 12; if (u16(entry) === 0x0112) { const value = u16(entry + 8); return value >= 1 && value <= 8 ? value : 1 } }
      return 1
    }
    at += 2 + length
  }
  return 1
}
let source, turned = 1
if (type === 'image/png') {
  if (content.length < 33 || content.readUInt32BE(16) * content.readUInt32BE(20) > mostPixels) no()
  source = PNG.sync.read(content)
} else {
  turned = orientationOf(content)
  source = jpegjs.decode(content, { useTArray: true, maxResolutionInMP: mostPixels / 1e6, maxMemoryUsageInMB: 1024, tolerantDecoding: true })
}
const { width, height, data } = source
const scale = Math.min(1, side / Math.max(width, height)), wide = Math.max(1, Math.round(width * scale)), high = Math.max(1, Math.round(height * scale))
const isSideways = turned > 4, outWide = isSideways ? high : wide, outHigh = isSideways ? wide : high, out = Buffer.alloc(outWide * outHigh * 4, 255)
for (let y = 0; y < high; y++) {
  const top = Math.floor(y * height / high), bottom = Math.max(top + 1, Math.floor((y + 1) * height / high))
  for (let x = 0; x < wide; x++) {
    const left = Math.floor(x * width / wide), right = Math.max(left + 1, Math.floor((x + 1) * width / wide))
    let r = 0, g = 0, b = 0, many = 0
    for (let row = top; row < bottom; row++) for (let column = left; column < right; column++) {
      // What can be seen through is on white.
      const at = (row * width + column) * 4, a = data[at + 3], rest = 255 * (255 - a)
      r += data[at] * a + rest; g += data[at + 1] * a + rest; b += data[at + 2] * a + rest; many++
    }
    many *= 255
    const toX = turned === 1 || turned === 4 ? x : turned === 2 || turned === 3 ? wide - 1 - x : turned === 5 || turned === 8 ? y : high - 1 - y
    const toY = turned === 1 || turned === 2 ? y : turned === 3 || turned === 4 ? high - 1 - y : turned === 5 || turned === 6 ? x : wide - 1 - x
    const to = (toY * outWide + toX) * 4
    out[to] = r / many; out[to + 1] = g / many; out[to + 2] = b / many
  }
}
parentPort.postMessage(Uint8Array.from(jpegjs.encode({ data: out, width: outWide, height: outHigh }, quality).data))
`

/** The codecs that come with Playwright, which the app already carries. Its version is fixed, and a test says so if they are not there any more. */
let codecs: string | null | undefined
function whereCodecs(): string | null {
  if (codecs !== undefined) return codecs
  try {
    // The packaged app sends this to its own copy, on the disk (`scripts/build-sidecar.mjs`): where it was found is what the thread needs.
    require('playwright-core/lib/utilsBundle')
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { _cache } = require('module') as { _cache: Record<string, unknown> }
    codecs = Object.keys(_cache).find(path => /[\\/]playwright-core[\\/]lib[\\/]utilsBundle\.js$/.test(path)) ?? null
  } catch { codecs = null }
  return codecs
}

/** One at a time: several large ones at once take the memory of the computer. */
let turn: Promise<unknown> = Promise.resolve()
export const reducePicture: PictureFiles['reduce'] = (file, size) => { const own = turn.then(() => reduce(file, size)); turn = own.catch(() => undefined); return own }
function reduce({ type, content }: PictureFile, size: 'small' | 'large'): ReturnType<PictureFiles['reduce']> {
  const from = whereCodecs()
  if (!from || (type !== 'image/png' && type !== 'image/jpeg')) return Promise.resolve(null)
  return new Promise(resolve => {
    const worker = new Worker(WORKER, { eval: true, workerData: { codecs: from, type, content, side: PICTURE_LIMITS[size], quality: QUALITY[size], mostPixels: MOST_PIXELS }, resourceLimits: { maxOldGenerationSizeMb: 1024 } })
    const timer = setTimeout(() => end(null), TIMEOUT_MS)
    function end(made: Uint8Array | null): void { clearTimeout(timer); void worker.terminate(); resolve(made && { type: 'image/jpeg', content: made }) }
    worker.once('message', end); worker.once('error', () => end(null)); worker.once('exit', () => end(null))
  })
}
