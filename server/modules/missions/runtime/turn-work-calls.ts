/**
 * The calls of a group, whole, for whoever opens its line: the conversation says only what kind of work it was and how
 * much (`turn-transcript.ts`). They are not stored twice; they are read again from the journal of the session.
 */
import { workKindOf, type SessionEventEnvelope, type WorkKind } from '../../agent-sessions'
import { toolInputView, toolOutputView } from './mission-tool-detail'

/** A call as a window draws it. */
export interface WorkCall {
  id: string
  tool: string
  do: WorkKind
  input?: string
  detail?: string
  detailTruncated?: true
  output?: string
  isError?: true
  at: string
  doneAt?: string
}

/** `count`: how many calls it has. `last`: null while more may come. */
export interface WorkSpan { first: number; last: number | null; count: number }

/** A group is the calls that follow one another: the first `count` that begin at its first event. */
export async function readWorkCalls(read: (afterSeq: number) => Promise<{ events: SessionEventEnvelope[]; hasMore: boolean }>, { first, last, count }: WorkSpan): Promise<WorkCall[]> {
  const calls = new Map<string, WorkCall>()
  let after = first - 1
  for (;;) {
    const { events, hasMore } = await read(after)
    for (const { seq, event } of events) {
      if (last !== null && seq > last) return [...calls.values()]
      after = seq
      if (event.type !== 'turn.tool') continue
      const known = calls.get(event.toolUseId)
      if (event.phase === 'started') {
        const kind = workKindOf(event.name, event.input)
        if (!known && calls.size < count && kind !== 'plan') calls.set(event.toolUseId, { id: event.toolUseId, tool: event.name, do: kind, ...toolInputView(event.input), at: event.at })
      } else if (known) calls.set(event.toolUseId, { ...known, output: toolOutputView(event.output), ...(event.isError ? { isError: true } : {}), doneAt: event.at })
    }
    if (!hasMore || !events.length) return [...calls.values()]
  }
}
