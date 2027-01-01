/** The schedule of a computer, looked at and changed from another one of the person: both ends of the same call (`domain/schedule-there.ts`). */
import { gunzipSync, gzipSync } from 'zlib'
import type { OrderView } from '../domain/contract'
import type { OrderOf, OrderReply } from '../domain/orders'
import { LONGEST_ANSWER } from '../domain/phone-calls'
import { readAsk, withProjects, type ScheduleAsk, type ScheduleSaid } from '../domain/schedule-there'

/** `most`: bytes that how everything is may take, packed. Throws when nobody answers, which says nothing of what was done. */
export type AnswerSchedule = (device: string, shared: readonly string[], ask: ScheduleAsk, most: number) => Promise<ScheduleSaid>
/** What a reply carries is a little over 60 KB: this is for how everything is, and the rest for what was asked. */
const VIEW_BYTES = 40 * 1024, MOST = 60 * 1024

interface Shared { /** In the cloud. */ id: string; projectId: string }
const packed = (said: unknown): string => gzipSync(JSON.stringify(said)).toString('base64')

/** Here, for the computer that asks. What is given an hour may have been written there a moment ago: it is brought first. */
export async function answerThere(order: OrderOf<'call'>, sender: string, answer: AnswerSchedule, shared: readonly Shared[], inStep: () => Promise<unknown>): Promise<OrderReply> {
  const ask = readAsk(order.args.ask)
  if (!ask) return { v: 1, state: 'refused', code: 'bad_order' }
  if (ask.path === '/items' && ask.method === 'POST') await inStep().catch(() => undefined)
  const said = withProjects(await answer(sender, shared.map(({ projectId }) => projectId), withProjects(ask, new Map(shared.map(({ id, projectId }) => [id, projectId]))), VIEW_BYTES), new Map(shared.map(({ id, projectId }) => [projectId, id])))
  // What begins here is seen there as anything that is built: nobody waits for it to have left.
  void inStep().catch(() => undefined)
  const whole = packed(said), { view: _view, ...alone } = said
  return { v: 1, state: 'done', answer: whole.length <= MOST ? whole : packed(alone) }
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
export const askedFor = (ask: ScheduleAsk, shared: readonly Shared[]): Record<string, unknown> => ({ ask: withProjects(ask, new Map(shared.map(({ id, projectId }) => [projectId, id]))) })
/** Why there is no answer: its computer is not there, it has an earlier version, nobody knows whether it was done, or it said no. */
export type NoAnswer = 'there-off' | 'there-older' | 'there-silent' | 'there-refused'
/** Here, what the other one answered. */
export function heardFrom({ state, code, detail }: OrderView, answer: string | undefined, shared: readonly Shared[]): ScheduleSaid | { no: NoAnswer; why?: string } {
  if (state === 'done' && answer) {
    const said: unknown = JSON.parse(gunzipSync(Buffer.from(answer, 'base64'), { maxOutputLength: LONGEST_ANSWER }).toString('utf8'))
    if (isObject(said) && typeof said.status === 'number' && 'answer' in said) return withProjects(said as unknown as ScheduleSaid, new Map(shared.map(({ id, projectId }) => [id, projectId])))
    // The door of the phones, where there is no such tool: its version is from before.
    return { no: 'there-older' }
  }
  if (state === 'refused' && code !== 'expired') return { no: 'there-refused', ...(code ? { why: detail ? `${code}: ${detail}` : code } : {}) }
  return { no: state === 'unknown' || state === 'done' || state === 'running' ? 'there-silent' : 'there-off' }
}
