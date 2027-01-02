import { API_ORIGIN } from '../../../lib/origin'
import type { EngineChosen } from '../../missions/components/useEngineChoice'
import type { Choices, Lack, Outcome, Scheduled } from './view'

/** What was done, as it came out: who has that hour now, and who has not and why. */
export type Done = Outcome & { groupId: string }

export interface Chosen { projectId: string; what: Scheduled }
/** Who builds the chosen ones and what each may take at most. Null: what each one already has. */
export interface Build { engine: EngineChosen | null; budget: { minutes: number | null; spendUsd: number | null } | null }
export interface Plan { startsAt: string; endsAt: string; timeZone: string; spendUsd: number | null; /** What is left free of the plan, in percent. Null: nothing. */ keepFree: number | null; awakeFromNow?: boolean }

/** One route of the app. A refusal throws, with its `code`. */
export async function ask<Answer>(method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await fetch(`${API_ORIGIN}${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  const answer = await response.json() as Answer & Refusal & { error?: string }
  if (!response.ok) throw Object.assign(new Error(answer.error ?? `HTTP ${response.status}`), { code: answer.code, about: answer.about })
  return answer
}
/** Why it was not done, and what it is about. */
export interface Refusal { code?: string; about?: Array<{ projectId: string; what: Scheduled; why: string }> }
/** Where a schedule is asked: its own routes, and the three things of its computer that its page has buttons for. */
export interface Door {
  ask: <Answer>(method: string, path: string, body?: unknown) => Promise<Answer>
  retry: (projectId: string, specId: number) => Promise<unknown>
  settings: (change: { keepAwake: 'runs' } | { railCapacity: number }) => Promise<unknown>
}
export type ScheduleApi = ReturnType<typeof createScheduleApi>
export const createScheduleApi = ({ ask, retry, settings }: Door) => ({
  choices: () => ask<Choices>('GET', '/choices'),
  /** What is missing for one that is launched by hand. `agent`: who would build it, if it is not the usual one. */
  missing: ({ projectId, what }: Chosen, agent?: string | null) => ask<{ lacks: Lack[] }>('GET', `/look?${new URLSearchParams({ projectId, ...('spec' in what ? { spec: String(what.spec) } : what), ...(agent ? { agent } : {}) })}`),
  add: (plan: Plan | { groupId: string }, items: Chosen[], { engine, budget }: Build = { engine: null, budget: null }) => ask<Done>('POST', '/items', { ...plan, items, ...(engine ? { engine } : {}), ...(budget ? { budget } : {}) }),
  change: (groupId: string, change: Partial<Plan> & { order?: string[] }) => ask<Done>('PATCH', `/groups/${groupId}`, change),
  move: (ids: string[], to: Plan | { groupId: string }) => ask<Done>('POST', '/items/move', { ids, ...to }),
  remove: (ids: string[]) => ask<Done>('POST', '/items/remove', { ids }),
  /** Undoes a removal, while their hour is still ahead: the same place and the same list. */
  restore: (ids: string[]) => ask('POST', '/items/restore', { ids }),
  /** Who builds them and what each may take, while they wait. */
  rebuild: (ids: string[], { engine, budget }: Build) => ask('PATCH', '/items', { ids, ...(engine ? { engine } : {}), ...(budget ? { budget } : {}) }),
  /** What waits begins now; what was left halfway goes on now. */
  launch: (ids: string[]) => ask<Done>('POST', '/items/launch', { ids }),
  goOn: (groupId: string) => ask('POST', `/groups/${groupId}/go-on`),
  look: (ids: string[]) => ask('POST', '/items/look', { ids }),
  /** What a Spec waits for on its rail is there: it is tried at once, with everything that waits for the same. */
  retry,
  /** Two settings of the app, that already have their route: whether the computer stays awake while something works, and how many rails work at once. */
  keepAwake: () => settings({ keepAwake: 'runs' }),
  setPlaces: (railCapacity: number) => settings({ railCapacity }),
})
/** The person has been told: what the server had for them (`tell`). Only of this computer: another one tells its own. */
export const tellDone = (ids: string[]): Promise<unknown> => ask('POST', '/api/schedule/told', { ids })

/** Of another computer, why there was no answer. Of one that took it and never said how it ended, nobody here knows whether it was done. */
export const NO_ANSWER = { 'there-off': 'there.off', 'there-older': 'there.older', 'there-silent': 'there.silent', 'there-refused': 'there.refused', earlier_version: 'there.older', offline: 'there.offline', not_compared: 'there.refused', 'not-shared': 'there.notShared' } as const
/** The refusals that have words of their own; any other says only that nothing changed. */
const SAID = { 'bad-hour': 'error.past', 'bad-end': 'dialog.limitBefore', 'too-many': 'error.tooMany', 'already-begun': 'error.started', over: 'error.changed', 'not-ready': 'error.changed', 'unknown-group': 'error.changed', 'unknown-item': 'error.changed', changed: 'error.changed', ...NO_ANSWER } as const
export const refusalKey = <Other extends 'error.save' | 'error.change' | 'error.launch'>(error: unknown, other: Other): (typeof SAID)[keyof typeof SAID] | Other => SAID[(error as { code?: string }).code as keyof typeof SAID] ?? other

interface Computer { id: string; name: string }
/** Why not, and the other computer that it was asked of. */
export interface PlanRefusal { code?: string; computer?: Computer }
/** The plan that an agent wrote in a message: what it would do now, and doing it. It is always read from the saved message. */
async function plan<Answer>(conversationId: string, messageId: string, act: 'preview' | 'apply', body: unknown): Promise<Answer> {
  const response = await fetch(`${API_ORIGIN}/api/agent/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/schedule-plan/${act}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = await response.json() as Answer & PlanRefusal & { error?: string }
  if (!response.ok) throw Object.assign(new Error(answer.error ?? `HTTP ${response.status}`), { code: answer.code, computer: answer.computer })
  return answer
}
export interface PlanPreview { reason: string | null; decided: boolean; outcome: Outcome; /** Where it would start, when it is not this computer. */ computer?: Computer }
/** What was accepted, as the message keeps it. */
export interface PlanAccepted { groupId: string; startsAt: string; computer?: Computer }
export const schedulePlanApi = {
  preview: (conversationId: string, messageId: string, proposalIndex: number) => plan<PlanPreview>(conversationId, messageId, 'preview', { proposalIndex }),
  /** `seen`: what the card showed. If it is another by now, the answer is `changed` and nothing is done. */
  apply: (conversationId: string, messageId: string, proposalIndex: number, seen: string) => plan<PlanAccepted>(conversationId, messageId, 'apply', { proposalIndex, seen }),
}
