/**
 * The pictures of the missions, on the phone. They are on the computer where each mission is: that one is asked for them, small to be seen in
 * their place and larger when the person opens one, and what comes stays in this browser, sealed for this phone alone. The server only passes them.
 */
import { openPicture, sealPicture, type PicturePlace } from '../../../server/modules/cloud-profiles/domain/encryption'
import { PICTURE_LIMITS, readPictures, writeAsk, writePictures, type Picture, type PictureSize, type WhichPicture } from '../../../server/modules/cloud-profiles/domain/pictures'
import { seenHash } from '../../../server/modules/cloud-profiles/domain/orders'
import { CloudRefusal, isToWait } from '../../../server/modules/cloud-profiles/ports'
import type { Reply } from './answers'
import type { Cloud } from './cloud'
import type { Desk } from './desk/desk'
import { forgetPictures, pictureOf } from './desk/picture-ids'
import type { Keep } from './keep'
import type { Session } from './session'
import { base64Of, bytesOf } from './unseal'

/** The ones that the page asks for at the same time go together. */
const TOGETHER_MS = 60
/** A computer that is on looks every fifteen seconds, or sooner. Past this, it is off or it has no network. */
const PATIENCE_MS = 40_000, EVERY_MS = 1_500
/** As long as the message that names them can wait. */
const SENT_LIFE_MS = 3_600_000
/** `computer_off`: nobody answers there. `older`: neither that computer nor the cloud know of pictures yet. */
export type WhyNotSeen = Extract<Picture, { why: string }>['why'] | 'computer_off' | 'older' | 'offline'
class NotSeen extends Error { constructor(readonly why: WhyNotSeen) { super(why) } }
type Seen = Extract<Picture, { content: Uint8Array }>
interface Wanted { which: WhichPicture; done: (seen: Seen) => void; failed: (error: unknown) => void }

export interface PicturesDeps {
  keep: Pick<Keep, 'picture' | 'keepPicture'>
  cloud: Pick<Cloud, 'sendPicture' | 'picture' | 'dropPicture'>
  session: Pick<Session, 'identity' | 'credentials' | 'self' | 'peer' | 'offers'>
  desk: Desk
  now: () => number
  wait?: (ms: number) => Promise<void>
}
export type Pictures = ReturnType<typeof createPictures>
export function createPictures({ keep, cloud, session, desk, now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: PicturesDeps) {
  const ROUTE = /^GET \/v1\/projects\/([^/]+)\/missions\/([^/]+)\/attachments\/([^/]+)$/
  /** What is on its way, by what it is kept as: nobody asks twice for the same one. */
  const coming = new Map<string, Promise<Seen>>()
  let together = new Map<string, Wanted[]>()
  const own = () => { const self = session.self(); if (!self) throw new NotSeen('offline'); return self }

  async function kept(key: string): Promise<Seen | null> {
    const self = own(), body = await keep.picture(self.id, key, now()).catch(() => undefined)
    if (!body) return null
    try { const [one] = readPictures(await openPicture(body, self, self, { accountId: self.accountId, pictureId: key, what: 'answer' })) ?? []; return one && !('why' in one) ? one : null } catch { return null }
  }
  async function keepIt(key: string, seen: Seen): Promise<void> {
    const self = own()
    await keep.keepPicture(self.id, key, await sealPicture(writePictures([seen]), self, self, { accountId: self.accountId, pictureId: key, what: 'answer' }), now())
  }

  /** Asked of the computer that has the mission, all of them in one go. */
  async function ask(projectId: string, mission: string, size: PictureSize, pictures: WhichPicture[]): Promise<Picture[]> {
    const project = desk.projects.get(projectId), holder = project?.missions.get(mission)?.content.home, self = own()
    if (!project || !holder) throw new NotSeen('not_there')
    if (session.offers('pictures') === false || !desk.computers.saysOf(holder)?.pictures) throw new NotSeen('older')
    const peer = session.peer(holder), id = crypto.randomUUID(), who = session.credentials(), place = (what: PicturePlace['what']): PicturePlace => ({ accountId: self.accountId, pictureId: id, what })
    if (!peer) throw new NotSeen('not_here')
    const content = writeAsk({ v: 1, at: now(), profile: project.profile.id, project: project.row.id, mission, size, pictures })
    await cloud.sendPicture(who, { id, to: holder, body: base64Of(await sealPicture(content, self, peer, place('ask'))), expiresInMs: Math.max(60_000, PATIENCE_MS) })
    const until = now() + PATIENCE_MS
    try {
      while (now() < until) {
        await wait(EVERY_MS)
        if (session.self()?.id !== self.id) throw new NotSeen('offline')
        const answer = await cloud.picture(who, id).catch(error => { if (error instanceof CloudRefusal && !isToWait(error)) throw error; return null })
        if (answer === null) continue
        const given = readPictures(await openPicture(bytesOf(answer), self, peer, place('answer')))
        if (given?.length !== pictures.length) throw new Error('not what was asked for')
        return given
      }
    } finally { void cloud.dropPicture(who, id).catch(() => undefined) }
    throw new NotSeen('computer_off')
  }
  function wanted(projectId: string, mission: string, size: PictureSize, which: WhichPicture): Promise<Seen> {
    return new Promise((done, failed) => {
      const key = JSON.stringify([projectId, mission, size]), list = together.get(key) ?? []
      list.push({ which, done, failed })
      together.set(key, list)
      if (list.length > 1) return
      void wait(TOGETHER_MS).then(async () => {
        const all = together.get(key) ?? [], each = size === 'small' ? PICTURE_LIMITS.each : 1
        together.delete(key)
        for (let from = 0; from < all.length; from += each) {
          const some = all.slice(from, from + each)
          try {
            const given = await ask(projectId, mission, size, some.map(one => one.which))
            some.forEach((one, at) => { const picture = given[at]!; if ('why' in picture) one.failed(new NotSeen(picture.why)); else one.done(picture) })
          } catch (error) { all.slice(from).forEach(one => one.failed(error)); return }
        }
      })
    })
  }
  async function see(projectId: string, mission: string, which: WhichPicture, size: PictureSize): Promise<Seen> {
    const keyOf = (size: PictureSize): Promise<string> => seenHash(JSON.stringify([projectId, mission, which.message, which.name, which.nth, size])), key = await keyOf(size)
    // The one that was opened serves for its place too.
    const there = await kept(key) ?? (size === 'small' ? await kept(await keyOf('large')) : null)
    if (there) return there
    const going = coming.get(key) ?? wanted(projectId, mission, size, which).then(async seen => { await keepIt(key, seen).catch(error => console.warn('[cloud] a picture was not kept:', error)); return seen }).finally(() => coming.delete(key))
    coming.set(key, going)
    return going
  }

  return {
    asks: (asked: string): boolean => ROUTE.test(asked),
    async answer(asked: string, query: URLSearchParams): Promise<Reply> {
      const [, project = '', mission = '', id = ''] = ROUTE.exec(asked) ?? []
      try {
        const which = pictureOf(decodeURIComponent(id))
        if (!which) throw new NotSeen('not_there')
        const { type, content } = await see(decodeURIComponent(project), decodeURIComponent(mission), { message: which.message, name: which.name, nth: which.nth }, query.get('size') === 'large' ? 'large' : 'small')
        return { status: 200, json: { attachment: { id, name: which.name, mimeType: type, size: content.length }, base64: base64Of(content) } }
      } catch (error) {
        if (error instanceof NotSeen) return { status: 409, json: { error: error.why } }
        if (error instanceof CloudRefusal && error.status === 429) return { status: 409, json: { error: 'too_many' } }
        console.warn('[cloud] a picture did not come:', (error as Error).message)
        return { status: 409, json: { error: 'offline' } }
      }
    },
    /** The ones of a message, before it. Their ids. */
    async send(to: string, pictures: ReadonlyArray<{ name: string; content: Uint8Array }>): Promise<Array<{ id: string; name: string }>> {
      const self = own(), peer = session.peer(to), who = session.credentials(), sent: Array<{ id: string; name: string }> = []
      if (!peer) throw new NotSeen('not_here')
      try {
        for (const { name, content } of pictures) {
          const id = crypto.randomUUID()
          sent.push({ id, name })
          await cloud.sendPicture(who, { id, to, body: base64Of(await sealPicture(content, self, peer, { accountId: self.accountId, pictureId: id, what: 'sent' })), expiresInMs: SENT_LIFE_MS })
        }
      } catch (error) { for (const { id } of sent) void cloud.dropPicture(who, id).catch(() => undefined); throw error }
      return sent
    },
    /** Nobody is in any more. What comes now is of nobody. */
    forget(): void { forgetPictures(); coming.clear(); together = new Map() },
  }
}
