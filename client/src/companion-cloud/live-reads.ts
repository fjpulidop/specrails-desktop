/**
 * A mission as it is at this moment on the computer that has it, read over the direct line: with what its agent is writing, which is not in the copy.
 * It is said as the copy says it, so that the app shows the same one way and the other: that it is on that computer, and nothing to decide that is not asked apart (`orders.ts`).
 *
 * What cannot be read like this, for whatever reason, is read in the copy.
 */
import { isLiveRead } from '../../../server/modules/cloud-profiles/domain/live-link'
import { attachedId } from '../../../server/modules/missions/runtime/written-path'
import type { Reply } from './answers'
import type { Desk } from './desk/desk'
import { samePictureId, typeOf } from './desk/picture-ids'
import type { Live } from './live'

type Args = Record<string, unknown>
const isObject = (value: unknown): value is Args => !!value && typeof value === 'object' && !Array.isArray(value)
const rowsOf = (value: unknown): Args[] => Array.isArray(value) ? value.filter(isObject) : []
const textOf = (value: unknown): string => typeof value === 'string' ? value : ''

/** The pictures of a message are asked for as the ones of the copy are (`desk/missions.ts`), and have the same ids: whoever has seen one does not ask for it again. */
function picturesAsInTheCopy(message: Args): Args[] {
  const all = rowsOf(message.attachments), seen = new Map<string, number>()
  const attached = all.filter(one => one.writtenAs === undefined).map(one => { const name = textOf(one.name), nth = seen.get(name) ?? 0; seen.set(name, nth + 1); return { one, which: { message: textOf(message.id), name, nth } } }).filter(({ which }) => typeOf(which.name))
  // The path of this one stays on its computer: it is said by the number that it has there.
  const written = all.filter(one => one.writtenAs !== undefined).map(one => ({ one, which: { message: textOf(message.id), name: `attachment:${textOf(one.id)}`, nth: 0 } })).filter(({ which }) => attachedId(which.name))
  return [...attached, ...written].map(({ one, which }, place) => ({ ...one, id: samePictureId(which, place) }))
}

export function createLiveReads({ desk, live }: { desk: Desk; live: () => Pick<Live, 'isOpen' | 'read'> | null }) {
  /** How each one was headed the last time: what is as it was is left out of an answer. */
  const heads = new Map<string, Args>()
  return {
    /** Null: it has to be read in the copy. */
    async read(tool: string, { on: _on, ...args }: Args): Promise<Reply | null> {
      const line = live(), id = textOf(args.ref).replace(/^mission:/, ''), found = line && isLiveRead(tool, args) ? desk.projects.ofMission(id) : undefined, home = found?.paper.content.home
      // Only what the screen of a mission asks: it is the one that moves while it is looked at.
      if (!line || !found || !home || !line.isOpen(home) || (args.options as Args | undefined)?.view !== 'mobile') return null
      const { project } = found, reply = await line.read(home, { profile: project.profile.id, project: project.row.id, slug: project.row.slug, tool, args })
      const json = reply?.json
      if (reply?.status !== 200 || !isObject(json) || json.ok !== true || !isObject(json.data)) return null
      const { data } = json, head = isObject(data.conversation) ? data.conversation : heads.get(id)
      // It went to another computer a moment ago.
      if (isObject(data.conversation) && data.conversation.elsewhere) return null
      if (!head) return null
      heads.set(id, head)
      const { isStreaming, startedAt } = isObject(data.live) ? data.live : {} as Args
      const workingSince = isStreaming === true ? textOf(startedAt) || found.paper.content.workingSince || new Date().toISOString() : undefined
      return { status: 200, json: { ...json, data: {
        ...data, conversation: { ...head, elsewhere: { name: desk.computers.nameOf(home), computerId: home, ...(workingSince ? { workingSince } : {}) } },
        messages: rowsOf(data.messages).map(message => message.attachments === undefined ? message : { ...message, attachments: picturesAsInTheCopy(message) }),
        ...('cards' in data ? { cards: [] } : {}),
      } } }
    },
    forget(): void { heads.clear() },
  }
}
export type LiveReads = ReturnType<typeof createLiveReads>
