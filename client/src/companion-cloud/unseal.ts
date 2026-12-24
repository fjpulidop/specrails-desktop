/** What a record says, once opened. As Desktop writes it (`cloud-profiles/runtime/sealed.ts`), read with what a browser has. */
import { parseDocumentName, type Json, type SealedContent } from '../../../server/modules/cloud-profiles/domain/contract'
import type { SealedRecord } from './keep'
import type { PhoneCipher } from './session'

/** As Desktop: far more than what fits in a record. Only a broken one, or one made to fill the memory, is longer. */
const LONGEST = 128 * 1024 * 1024

export function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const characters = atob(base64), bytes = new Uint8Array(characters.length)
  for (let at = 0; at < characters.length; at++) bytes[at] = characters.charCodeAt(at)
  return bytes
}
export function base64Of(bytes: Uint8Array): string { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text) }

let last: Promise<void> = Promise.resolve()
/** Stops at `longest`, whatever is left: what is compressed says nothing of how long it is. One at a time: a phone has no room for many of the longest. */
export function unzipped(zipped: Uint8Array<ArrayBuffer>, longest = LONGEST): Promise<string> {
  const text = last.then(() => unzip(zipped, longest))
  last = text.then(() => undefined, () => undefined)
  return text
}
async function unzip(zipped: Uint8Array<ArrayBuffer>, longest: number): Promise<string> {
  const reader = new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(), decoder = new TextDecoder()
  let text = ''
  for (let length = 0; ;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    length += value.length
    if (length > longest) { await reader.cancel(); throw new Error('longer than anything the app writes') }
    text += decoder.decode(value, { stream: true })
  }
}

/** Throws when it does not open, or is not what its place says. Of an earlier key, `KeyNotHeld`. */
export async function unseal(cipher: PhoneCipher, { id, rev, body, keyVersion }: Pick<SealedRecord, 'id' | 'rev' | 'body' | 'keyVersion'>): Promise<SealedContent & { content: Json }> {
  const said = JSON.parse(new TextDecoder().decode(await cipher.open(id, rev, bytesOf(body), keyVersion))) as SealedContent | null
  if (typeof said?.name !== 'string' || said.content === undefined || await cipher.id(said.name) !== id) throw new Error('a record is not what it says')
  const { gz } = (said.content ?? {}) as { gz?: Json }
  return typeof gz === 'string' && parseDocumentName(said.name)?.kind === 'mission' ? { ...said, content: JSON.parse(await unzipped(bytesOf(gz))) as Json } : said
}
