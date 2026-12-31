/** What the pictures need of the rest. */
import type { Picture, PictureSize, WhichPicture } from '../domain/pictures'
import type { DeviceKeys } from '../ports'

export type { CloudApi } from '../ports'
export type { Json } from '../domain/contract'
export interface PictureFile { type: string; content: Uint8Array }
/** The attachments of the missions, on the disk of this computer. */
export interface PictureFiles {
  /** Null: that message has no such file here. */
  find(mission: string, which: WhichPicture): Promise<PictureFile | null>
  /** Smaller, and with nothing in it but the picture. Null: this computer cannot do it with one of its kind. */
  reduce(file: PictureFile, size: PictureSize): Promise<Extract<Picture, { content: Uint8Array }> | null>
  /** Its id as an attachment of that mission. Throws when it is not a picture. */
  keep(mission: string, sent: { name: string; content: Uint8Array }): Promise<string>
}
/** The ones of other computers that were seen here. */
export interface PictureCache {
  read(mission: string, key: string): Promise<Extract<Picture, { content: Uint8Array }> | null>
  write(mission: string, key: string, picture: Extract<Picture, { content: Uint8Array }>): Promise<void>
  /** Without a mission, all of them. */
  clear(mission?: string): void
}
export interface OwnedPictures { session: DeviceKeys & { offers(feature: 'pictures'): boolean; comparedDevices(): string[] } }
export interface StoredProjects { project(id: string): { id: string; profileId: string; projectId: string | null; } | undefined }
