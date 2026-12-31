/**
 * The pictures of a mission that are on other devices of the person: asked of the computers that may have them, small to be seen in their place and
 * larger when one is opened. A phone and a computer ask in the same way, each with its own way of reaching the cloud and of keeping what comes.
 * It runs in a browser too: nothing of Node here.
 */
import { openPicture, sealPicture, type OwnKeys, type Peer, type PicturePlace } from '../domain/encryption'
import { seenHash } from '../domain/orders'
import { PICTURE_LIMITS, readPictures, writeAsk, type Picture, type PictureSize, type WhichPicture } from '../domain/pictures'
import { CloudRefusal, isToWait } from '../ports'

/** The ones that are asked for at the same time go together. */
const TOGETHER_MS = 60
/** A computer that is on looks every fifteen seconds, or sooner. Past this, it is off or it has no network. */
const PATIENCE_MS = 40_000, EVERY_MS = 1_500, LIFE_MS = 60_000
/** `computer_off`: nobody answers there. `older`: neither that computer nor the cloud know of pictures yet. */
export type WhyNotSeen = Extract<Picture, { why: string }>['why'] | 'computer_off' | 'older' | 'offline'
export class NotSeen extends Error { constructor(readonly why: WhyNotSeen) { super(why) } }
export type Seen = Extract<Picture, { content: Uint8Array }>
interface Wanted { which: WhichPicture; done: (seen: Seen) => void; failed: (error: unknown) => void }

/** Who may have the pictures of a mission. */
export interface PictureHolders {
  profile: string
  project: string
  /** The one that has the mission, which has nearly all of them, and is asked alone. Null: this one, or nobody that can be asked. */
  home: string | null
  /** The mission may have been on these ones before. They are asked for what is missing. */
  others: string[]
}
export interface PictureAskerDeps {
  /** Throws `NotSeen` when nobody can be asked. */
  holders(projectId: string, mission: string): PictureHolders
  self(): (OwnKeys & Peer & { accountId: string }) | null
  /** Null: its letters were not compared here. */
  peer(id: string): Peer | null
  send(ask: { id: string; to: string; body: Uint8Array; expiresInMs: number }): Promise<void>
  /** Null: it waits. */
  answer(id: string): Promise<Uint8Array | null>
  drop(id: string): Promise<void>
  /** What came is kept where it was asked for. */
  kept(key: string, mission: string): Promise<Seen | null>
  keep(key: string, seen: Seen, mission: string): Promise<void>
  now(): number
  wait?(ms: number): Promise<void>
}

export type PictureAsker = ReturnType<typeof createPictureAsker>
export function createPictureAsker({ holders, self: who, peer: peerOf, send, answer, drop, kept, keep, now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: PictureAskerDeps) {
  /** What is on its way, by what it is kept as: nobody asks twice for the same one. */
  const coming = new Map<string, Promise<Seen>>()
  let together = new Map<string, Wanted[]>()
  const own = () => { const self = who(); if (!self) throw new NotSeen('offline'); return self }

  /** Of one computer, all of them in one go. */
  async function askOne(to: string, { profile, project }: PictureHolders, mission: string, size: PictureSize, pictures: WhichPicture[]): Promise<Picture[]> {
    const self = own(), peer = peerOf(to), id = crypto.randomUUID(), place = (what: PicturePlace['what']): PicturePlace => ({ accountId: self.accountId, pictureId: id, what })
    if (!peer) throw new NotSeen('not_here')
    const content = writeAsk({ v: 1, at: now(), profile, project, mission, size, pictures })
    await send({ id, to, body: await sealPicture(content, self, peer, place('ask')), expiresInMs: LIFE_MS })
    const until = now() + PATIENCE_MS
    try {
      while (now() < until) {
        await wait(EVERY_MS)
        if (who()?.id !== self.id) throw new NotSeen('offline')
        const given = await answer(id).catch(error => {
          // It took it away without a word: it does not give pictures to one like this.
          if (error instanceof CloudRefusal && error.status === 404) throw new NotSeen('older')
          if (error instanceof CloudRefusal && !isToWait(error)) throw error
          return null
        })
        if (given === null) continue
        const all = readPictures(await openPicture(given, self, peer, place('answer')))
        if (all?.length !== pictures.length) throw new Error('not what was asked for')
        return all
      }
    } finally { void drop(id).catch(() => undefined) }
    throw new NotSeen('computer_off')
  }
  type Told = Seen | { failed: unknown }
  const told = (given: Picture[]): Told[] => given.map(one => 'why' in one ? { failed: new NotSeen(one.why) } : one)
  /** `failed` of one that nobody has: that a computer which may have it did not answer says more than that the others do not. */
  async function askAll(projectId: string, mission: string, size: PictureSize, pictures: WhichPicture[]): Promise<Told[]> {
    const where = holders(projectId, mission), from = async (to: string, some: WhichPicture[]): Promise<Told[]> => { try { return told(await askOne(to, where, mission, size, some)) } catch (failed) { return some.map(() => ({ failed })) } }
    const all: Told[] = where.home ? await from(where.home, pictures) : pictures.map(() => ({ failed: new NotSeen('not_there') }))
    const isElsewhere = (one: Told): boolean => 'failed' in one && one.failed instanceof NotSeen && ['not_there', 'not_here', 'computer_off', 'older'].includes(one.failed.why)
    const missing = all.flatMap((one, at) => isElsewhere(one) ? [at] : [])
    if (!missing.length || !where.others.length) return all
    const answers = await Promise.all(where.others.map(to => from(to, missing.map(at => pictures[at]!))))
    missing.forEach((at, nth) => {
      const those = answers.map(answer => answer[nth]!)
      const off = those.find(one => 'failed' in one && one.failed instanceof NotSeen && one.failed.why === 'computer_off'), first = all[at] as { failed: NotSeen }
      all[at] = those.find(one => !('failed' in one)) ?? (['not_there', 'not_here'].includes(first.failed.why) ? off : undefined) ?? first
    })
    return all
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
            const given = await askAll(projectId, mission, size, some.map(one => one.which))
            some.forEach((one, at) => { const picture = given[at]!; if ('failed' in picture) one.failed(picture.failed); else one.done(picture) })
          } catch (error) { all.slice(from).forEach(one => one.failed(error)); return }
        }
      })
    })
  }

  return {
    /** Throws `NotSeen`, or what the cloud said. */
    async see(projectId: string, mission: string, { message, name, nth }: WhichPicture, size: PictureSize): Promise<Seen> {
      const keyOf = (size: PictureSize): Promise<string> => seenHash(JSON.stringify([projectId, mission, message, name, nth, size])), key = await keyOf(size)
      // The one that was opened serves for its place too.
      const there = await kept(key, mission) ?? (size === 'small' ? await kept(await keyOf('large'), mission) : null)
      if (there) return there
      const going = coming.get(key) ?? wanted(projectId, mission, size, { message, name, nth }).then(async seen => { await keep(key, seen, mission).catch(error => console.warn('[cloud] a picture was not kept:', error)); return seen }).finally(() => coming.delete(key))
      coming.set(key, going)
      return going
    },
    /** What comes now is of nobody. */
    forget(): void { coming.clear(); together = new Map() },
  }
}
/** Why one did not come, in a word that whoever draws it knows. */
export function whyNotSeen(error: unknown): WhyNotSeen {
  if (error instanceof NotSeen) return error.why
  if (error instanceof CloudRefusal && error.status === 429) return 'too_many'
  console.warn('[cloud] a picture did not come:', error instanceof Error ? error.message : error)
  return 'offline'
}
