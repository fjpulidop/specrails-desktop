/**
 * A `call` of the person's phone, carried out here: through the door of the phones that are connected directly, with what this project is
 * called here, and back with what the phone calls it.
 */
import { gzipSync } from 'zlib'
import { byItsId, isCallRead, isMove, isOfSchedule, itemOfCall, renamed, renamedAll, type CallAnswer, type ProjectNames } from '../domain/phone-calls'
import type { OrderView, SentThere } from '../domain/contract'
import { isQuick } from '../domain/live-link'
import type { OrderOf, OrderReply } from '../domain/orders'

export interface PhoneCallPorts {
  /** The door. `device`: the phone, by the id that it has in the account. Throws when nobody answers, which says nothing of what was done. */
  /** `shared`: every project that the phone has too, for what is of all of them. */
  phone(device: string, projectId: string, tool: string, args: Record<string, unknown>, shared?: readonly string[]): Promise<{ status: number; json: unknown }>
  /** What this computer calls the project. */
  slug(projectId: string): string
}

/** What is left for the rest of the reply, and for what sealing adds. */
const MOST = 60 * 1024
const packed = (answer: CallAnswer): string => gzipSync(JSON.stringify(answer)).toString('base64')
/** What does not fit is still told: that it was done, or what it says no with. The phone reads how it is now in its copy. */
export function answerThatFits({ after, ...answer }: CallAnswer): string {
  const whole = packed({ ...answer, ...(after === undefined ? {} : { after }) })
  if (whole.length <= MOST) return whole
  const alone = packed(answer)
  if (alone.length <= MOST) return alone
  const { data: _data, ...rest } = answer.json as Record<string, unknown>
  return packed({ status: answer.status, json: { ...rest, warnings: ['partial: the answer is too long to come through the cloud'] } })
}

const asObject = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
/** What a computer answered to whoever sent it a mission. */
export function sentThere({ order, answer }: { order: OrderView; answer?: CallAnswer }): SentThere {
  const { ok, summary, data, error } = asObject(answer?.json), { code, message, preview, confirmToken } = asObject(error), ref = asObject(data).ref
  if (!answer || ok === true) return { order, ...(typeof ref === 'string' && ref.startsWith('mission:') ? { mission: ref.slice('mission:'.length) } : {}) }
  const said = String(message ?? summary ?? code ?? answer.status).slice(0, 500)
  return typeof confirmToken === 'string' ? { order, asks: { confirm: confirmToken, effect: String(asObject(preview).effect ?? said).slice(0, 2_000) } } : { order, said }
}
export async function carryCall(order: OrderOf<'call'>, projectId: string, sender: string, ports: PhoneCallPorts, { picture, inStep, isLive = false, shared = [] }: { /** The projects that the two have, by the id that the phone gives each one. */ shared?: ReadonlyArray<{ id: string; projectId: string }>; /** The file that came with it. */ picture?: Uint8Array; /** Its phone has a direct line: what it has on the screen is read over it. */ isLive?: boolean; /** What it changed reaches the cloud, and what is there comes, before the phone is told, which looks at once. */ inStep: () => Promise<void> }): Promise<OrderReply> {
  if (isOfSchedule(order.tool, order.args)) {
    // By the names that they have here, and back by the ids that the phone has: two of them may be called the same in different computers.
    const pairs = shared.map(one => [byItsId(one.id), { id: one.projectId, slug: ports.slug(one.projectId) }] as const)
    const answer = await ports.phone(sender, projectId, order.tool, renamedAll(order.args, pairs), shared.map(one => one.projectId))
    if (!isCallRead(order.args)) { const arrives = inStep().catch(() => undefined); if (!isLive) await arrives }
    return { v: 1, state: 'done', answer: answerThatFits(renamedAll(answer, pairs.map(([there, here]) => [here, there] as const))) }
  }
  const { tool, slug } = order, there: ProjectNames = { id: order.project, slug }, here: ProjectNames = { id: projectId, slug: ports.slug(projectId) }
  const said = renamed(order.args, there, here), args = picture ? { ...said, options: { ...asObject(said.options), base64: Buffer.from(picture).toString('base64') } } : said
  // It may have begun a moment ago on the other one: what is gone on with is what there is now.
  if (isMove(args)) await inStep().catch(() => undefined)
  const { status, json } = await ports.phone(sender, projectId, tool, args)
  let after: unknown
  if (!isCallRead(args)) {
    if (tool === 'specrails_specs' && itemOfCall(args).startsWith('spec/')) {
      const state = await ports.phone(sender, projectId, tool, { action: 'record', project: projectId, ref: args.ref, options: { op: 'state' }, ...(args.lang === undefined ? {} : { lang: args.lang }) }).catch(() => null)
      if (state?.status === 200 && asObject(state.json).ok === true) after = state.json
    }
    const arrives = inStep().catch(() => undefined)
    if (!isLive || !isQuick(tool, args)) await arrives
  }
  return { v: 1, state: 'done', answer: answerThatFits(renamed({ status, json, ...(after === undefined ? {} : { after }) }, here, there)) }
}
/** What a phone reads over its direct line, as it is here now: nothing of it goes through the cloud. */
export async function readLive({ project, slug, tool, args }: { project: string; slug: string; tool: string; args: Record<string, unknown> }, projectId: string, sender: string, ports: PhoneCallPorts): Promise<{ status: number; json: unknown }> {
  const there: ProjectNames = { id: project, slug }, here: ProjectNames = { id: projectId, slug: ports.slug(projectId) }
  const { status, json } = await ports.phone(sender, projectId, tool, renamed(args, there, here))
  return { status, json: renamed(json, here, there) }
}
