/**
 * How a document is written inside its record, before it is sealed.
 *
 * A mission is mostly text, and a profile has a limit that its Specs need too: a long one goes compressed, about a
 * quarter of its size. It is still the `content` of its record, so a Specrails from before missions, which does not
 * know its name, goes on ignoring it.
 */
import { gunzipSync, gzipSync } from 'zlib'
import { parseDocumentName, type Json, type SealedContent } from '../domain/contract'

/** Under this, compressing gains nothing that matters. */
const SHORT = 8 * 1024
/** Far more than what fits in a record: only a broken one is longer. */
const LONGEST = 128 * 1024 * 1024
const isMission = (name: string): boolean => parseDocumentName(name)?.kind === 'mission'

export function writeSealed(document: SealedContent): string {
  const plain = JSON.stringify(document)
  if (document.content === null || plain.length < SHORT || !isMission(document.name)) return plain
  return JSON.stringify({ ...document, content: { gz: gzipSync(JSON.stringify(document.content)).toString('base64') } } satisfies SealedContent)
}
/** Throws when it is not one. */
export function readSealed(text: string): SealedContent {
  const document = JSON.parse(text) as SealedContent, { gz } = (document?.content ?? {}) as { gz?: Json }
  return typeof gz === 'string' && isMission(document.name) ? { ...document, content: JSON.parse(gunzipSync(Buffer.from(gz, 'base64'), { maxOutputLength: LONGEST }).toString('utf8')) as Json } : document
}
