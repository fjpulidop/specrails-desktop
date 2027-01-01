import type { JournalDraft } from '../../../modules/events-journal'
import type { Counts, GroupView } from '../../../modules/schedule'

/** What the app says of a list each time that something of it changes (`desktop.schedule`). */
interface ListNow { id: string; moment: GroupView['moment']; counts: Counts; hold: GroupView['hold'] }
const ASKS: ReadonlySet<string> = new Set(['signin', 'spend', 'sameCause'])
/**
 * A list of what starts by itself, as a row of the event journal, so that `specrails_wait` answers when its night is over or something
 * of it needs the person. Each of its Specs is followed by its own ref besides. `status`: a word that every wait knows.
 */
export function scheduleDraft({ id, moment, counts, hold }: ListNow): JournalDraft {
  const needs = moment === 'ahead' ? counts.needsYou : moment === 'over' ? counts.paused + counts.missed : 0, asks = moment === 'working' && !!hold && ASKS.has(hold.code), isOver = moment === 'over' && !counts.working
  return {
    projectId: null, refKind: 'schedule', refId: id, kind: 'schedule.status', status: asks || (needs && (moment === 'ahead' || isOver)) ? 'needs_you' : isOver ? 'succeeded' : moment === 'ahead' ? 'queued' : hold ? 'blocked' : 'running',
    // How many: one more that needs them is told again.
    hold: asks ? hold!.code : needs ? `${moment === 'ahead' ? 'missing' : 'left'}:${needs}` : hold?.code ?? null, attention: asks || (needs && (moment === 'ahead' || isOver)) ? 'blocked' : null, settled: isOver,
    title: null, detail: null, data: hold?.until ? { resumeAt: hold.until } : null, source: 'desktop.schedule',
  }
}
export function scheduleJournalDrafts(message: unknown): JournalDraft[] {
  const { type, lists } = (message ?? {}) as { type?: unknown; lists?: ListNow[] }
  return type === 'desktop.schedule' ? (lists ?? []).map(scheduleDraft) : []
}
