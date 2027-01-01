/** The pictures of a mission, which do not travel with it: each one has an id that says what the computer that has them is asked for. */
import type { WhichPicture } from '../../../../server/modules/cloud-profiles/domain/pictures'
import { attachedId } from '../../../../server/modules/missions/runtime/written-path'

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
/** What it is, by its name, which is all that is known here. Undefined: it is not a picture that a phone opens. One said by its id is known when it comes. */
export const typeOf = (name: string): string | undefined => attachedId(name) ? 'image/png' : TYPES[/\.([a-z]{3,4})$/i.exec(name)?.[1]?.toLowerCase() ?? '']

/** `isWritten`: the text of the message shows it, by this path. */
type Known = WhichPicture & { isWritten?: boolean }
/** The app takes no long ids, and a path can be: what each one is stays here, in memory, since the mission it is in was read. */
const known = new Map<string, Known>()
/** The same one each time, by its place in the message. */
export function pictureId(which: Known, place: number): string { const id = `cloud-${place}-${which.message}`; known.set(id, which); return id }
/** The same, without losing what was known of it: its path says more than its number. */
export function samePictureId(which: Known, place: number): string { const id = `cloud-${place}-${which.message}`; return known.has(id) ? id : pictureId(which, place) }
export const pictureOf = (id: string): Known | null => known.get(id) ?? null
export const forgetPictures = (): void => known.clear()
/** As the app keeps an attachment. Its size is not known here. */
export function pictureFile(id: string): { id: string; filename: string; storedName: string; mimeType: string; size: number; addedAt: string; writtenAs?: string } | null {
  const which = pictureOf(id), mimeType = which && typeOf(which.name)
  return which && mimeType ? { id, filename: attachedId(which.name) ? '' : which.name.split(/[\\/]/).at(-1)!, storedName: '', mimeType, size: 0, addedAt: '', ...(which.isWritten ? { writtenAs: which.name } : {}) } : null
}
