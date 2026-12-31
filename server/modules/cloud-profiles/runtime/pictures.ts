/**
 * The pictures that the phones and the other computers of the person ask this one for, and the ones that a phone sends with a message. Nothing of
 * them stays in the cloud. Only of a device whose letters were compared here, and only the pictures that a mission shows it already by their name.
 */
import type { CloudApi, Json, OwnedPictures, PictureFiles, StoredProjects } from './pictures-ports'
import type { MissionDocument } from '../domain/contract'
import { openPicture, sealPicture, type Peer } from '../domain/encryption'
import { PICTURE_LIMITS, isPictureType, readAsk, writePictures, type Picture, type PictureAsk } from '../domain/pictures'

const HOUR_MS = 3_600_000
/** Whoever looks at pictures is in front of the mission: the next ones come soon. */
const CLOSELY_MS = 3_000, CLOSELY_FOR_MS = 2 * 60_000, WAITING_MS = 15_000
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 300)

export interface PicturesDeps extends OwnedPictures {
  api: Pick<CloudApi, 'pictures' | 'picture' | 'answerPicture' | 'dropPicture'>
  store: StoredProjects
  files: PictureFiles
  /** A mission of a project as the cloud has it, or as it is here. */
  read(project: { id: string; profileId: string; projectId: string }, local: `mission/${string}`): Json | undefined
  /** Null: it is of this computer. Undefined: there is none. */
  mission(id: string): object | null | undefined
  now(): number
  /** Somebody began to ask: the next look was planned for later than `rhythm` says now. */
  hurry(): void
}

export type Pictures = ReturnType<typeof createPictures>
export function createPictures({ api, session, store, files, read, mission, now, hurry }: PicturesDeps) {
  let mail: string | null | undefined, askedAt = -Infinity, working: Promise<void> | null = null, again = false, stopped = false
  /** When each device asked, in the last hour. */
  const asked = new Map<string, number[]>()

  function areTooMany(device: string, many: number): boolean {
    const lately = (asked.get(device) ?? []).filter(at => at > now() - HOUR_MS)
    if (lately.length + many > PICTURE_LIMITS.perHour) return true
    asked.set(device, [...lately, ...Array<number>(many).fill(now())])
    return false
  }
  async function find({ profile, project: id, mission: local, size, pictures }: PictureAsk, device: string): Promise<Picture[]> {
    const all = (why: Extract<Picture, { why: string }>['why']): Picture[] => pictures.map(() => ({ why }))
    const project = store.project(id)
    if (!project?.projectId || project.profileId !== profile) return all('not_there')
    const home = mission(local)
    if (home === undefined) return all('not_here')
    const document = read({ ...project, projectId: project.projectId }, `mission/${local}`) as unknown as MissionDocument | null | undefined, said = new Set(document?.messages.map(message => message.id))
    if (areTooMany(device, pictures.length)) return all('too_many')
    const found: Picture[] = []
    for (const which of pictures) {
      const file = said.has(which.message) ? await files.find(local, which) : null
      // It was here before: what was made then is still here, and the rest is where it is now.
      found.push(!file || !isPictureType(file.type) ? { why: home ? 'not_here' : 'not_there' } : await files.reduce(file, size).catch(() => null) ?? (file.content.length <= PICTURE_LIMITS.asItIs[size] ? { type: file.type, content: file.content } : { why: 'too_large' }))
    }
    return found
  }
  async function answer(id: string, from: string, body: string): Promise<void> {
    const own = session.self(), device = session.compared(from)
    if (!own) return
    // Nobody that the person compared here: it is told nothing, and what it left goes.
    if (!device) return api.dropPicture(id)
    const place = { accountId: own.accountId, pictureId: id }
    let ask: PictureAsk | null = null
    try { ask = readAsk(await openPicture(Buffer.from(body, 'base64'), own, device, { ...place, what: 'ask' })) } catch { /* it is not one */ }
    if (!ask || ask.at > now() + PICTURE_LIMITS.aheadMs || ask.at < now() - PICTURE_LIMITS.lifeMs) return api.dropPicture(id)
    const isFirst = now() - askedAt >= CLOSELY_FOR_MS
    askedAt = now()
    if (isFirst) hurry()
    const content = writePictures(await find(ask, from))
    // It took a while: who was removed meanwhile gets nothing, nor does anybody of another account.
    if (stopped || session.self()?.id !== own.id || !session.compared(from)) return
    await api.answerPicture(id, Buffer.from(await sealPicture(content, own, device, { ...place, what: 'answer' })).toString('base64'))
  }
  async function look(heard: string | null | undefined): Promise<void> {
    const { waiting } = await api.pictures()
    if (heard !== undefined) mail = heard
    for (const { id, from, body } of waiting) {
      if (stopped) return
      if (body !== null) await answer(id, from, body).catch(error => { mail = undefined; console.warn('[cloud-profiles] a picture could not be given:', messageOf(error)) })
    }
  }

  async function open(from: Peer, id: string): Promise<Uint8Array> {
    const own = session.self()
    if (!own) throw new Error('This computer is not in the account.')
    const body = await api.picture(id)
    if (body === null) throw new Error('A picture did not arrive.')
    return openPicture(Buffer.from(body, 'base64'), own, from, { accountId: own.accountId, pictureId: id, what: 'sent' })
  }

  return {
    /** Nobody waits for it: making them smaller takes a moment. `heard`: the mark that the mailbox has now. */
    attend(heard: string | null | undefined): void {
      if (stopped || !session.offers('pictures') || !session.self() || !session.comparedDevices().length || (heard !== undefined && heard === mail)) return
      if (working) { again = true; return }
      working = look(heard).catch(error => console.warn('[cloud-profiles] the pictures could not be looked at:', messageOf(error)))
        .finally(() => { working = null; if (again) { again = false; mail = undefined } })
    },
    /** How long until the next look, at most. Null: nobody can ask for one. */
    rhythm(): number | null {
      if (!session.offers('pictures') || !session.comparedDevices().length) return null
      return again || now() - askedAt < CLOSELY_FOR_MS ? CLOSELY_MS : WAITING_MS
    },
    /** The ones that came with a message, kept as its attachments. Throws when one is not there any more, or is not a picture: then the message is not sent. */
    async take(to: string, from: Peer, sent: ReadonlyArray<{ id: string; name: string }>): Promise<string[]> {
      if (!session.self()) throw new Error('This computer is not in the account.')
      const contents: Array<{ name: string; content: Uint8Array }> = []
      for (const { id, name } of sent) contents.push({ name, content: await open(from, id) })
      const kept: string[] = []
      for (const one of contents) kept.push(await files.keep(to, one))
      // One that cannot be said to have been taken goes by itself.
      for (const { id } of sent) void api.dropPicture(id).catch(() => undefined)
      return kept
    },
    /** One that came with a call. */
    async takeOne(from: Peer, id: string): Promise<Uint8Array> { const content = await open(from, id); void api.dropPicture(id).catch(() => undefined); return content },
    forget(): void { mail = undefined; askedAt = -Infinity; asked.clear() },
    idle: async (): Promise<void> => { await working },
    stop(): void { stopped = true },
  }
}
