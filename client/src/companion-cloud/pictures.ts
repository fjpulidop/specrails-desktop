/**
 * The pictures of the missions, on the phone. They are on the computer where each mission is: that one is asked for them, small to be seen in
 * their place and larger when the person opens one, and what comes stays in this browser, sealed for this phone alone. The server only passes them.
 */
import { openPicture, sealPicture } from '../../../server/modules/cloud-profiles/domain/encryption'
import { readPictures, writePictures } from '../../../server/modules/cloud-profiles/domain/pictures'
import { createPictureAsker, NotSeen, whyNotSeen, type PictureHolders, type Seen } from '../../../server/modules/cloud-profiles/runtime/picture-asker'
import type { Reply } from './answers'
import type { Cloud } from './cloud'
import type { Desk } from './desk/desk'
import { forgetPictures, pictureOf } from './desk/picture-ids'
import type { Keep } from './keep'
import type { Session } from './session'
import { base64Of, bytesOf } from './unseal'

/** As long as the message that names them can wait. */
const SENT_LIFE_MS = 3_600_000

export interface PicturesDeps {
  keep: Pick<Keep, 'picture' | 'keepPicture'>
  cloud: Pick<Cloud, 'sendPicture' | 'picture' | 'dropPicture'>
  session: Pick<Session, 'identity' | 'credentials' | 'self' | 'peer' | 'offers'>
  desk: Desk
  now: () => number
  wait?: (ms: number) => Promise<void>
}
export type Pictures = ReturnType<typeof createPictures>
export function createPictures({ keep, cloud, session, desk, now, wait }: PicturesDeps) {
  const ROUTE = /^GET \/v1\/projects\/([^/]+)\/missions\/([^/]+)\/attachments\/([^/]+)$/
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

  /** The computer that has the mission, and the others that say that they give pictures. */
  function holders(projectId: string, mission: string): PictureHolders {
    const project = desk.projects.get(projectId), home = project?.missions.get(mission)?.content.home, gives = (id: string): boolean => desk.computers.saysOf(id)?.pictures === true
    if (!project || !home) throw new NotSeen('not_there')
    const others = desk.computers.ids().filter(id => id !== home && gives(id) && session.peer(id))
    if (session.offers('pictures') === false || !(gives(home) || others.length)) throw new NotSeen('older')
    return { profile: project.profile.id, project: project.row.id, home: gives(home) ? home : null, others }
  }
  const asker = createPictureAsker({
    holders, self: () => session.self(), peer: id => session.peer(id), now, wait, kept, keep: keepIt,
    send: ({ body, ...ask }) => cloud.sendPicture(session.credentials(), { ...ask, body: base64Of(body) }),
    answer: async id => { const body = await cloud.picture(session.credentials(), id); return body === null ? null : bytesOf(body) },
    drop: id => cloud.dropPicture(session.credentials(), id),
  })

  return {
    asks: (asked: string): boolean => ROUTE.test(asked),
    async answer(asked: string, query: URLSearchParams): Promise<Reply> {
      const [, project = '', mission = '', id = ''] = ROUTE.exec(asked) ?? []
      try {
        const which = pictureOf(decodeURIComponent(id))
        if (!which) throw new NotSeen('not_there')
        const { type, content } = await asker.see(decodeURIComponent(project), decodeURIComponent(mission), which, query.get('size') === 'large' ? 'large' : 'small')
        return { status: 200, json: { attachment: { id, name: which.name, mimeType: type, size: content.length }, base64: base64Of(content) } }
      } catch (error) { return { status: 409, json: { error: whyNotSeen(error) } } }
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
    forget(): void { forgetPictures(); asker.forget() },
  }
}
