// The card of an Intent in its panel, in a window that goes on with what was pressed; the host that keeps it; and the
// person, who reads, types and presses.

import { expect, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, fireEvent, render, screen } from '../../../../../test-utils'
import { cloudStore } from '../../../../cloud-profiles/lib/cloud-store'
import { agreementStore } from '../../../lib/agreement-store'
import { cardDrafts } from '../../../lib/card-drafts'
import { movedSpecs } from '../../../lib/moved-specs'
import { specChainsStore } from '../../../lib/spec-chains-store'
import { specStandingStore } from '../../../lib/spec-standing-store'
import { specSummariesStore } from '../../../lib/spec-summaries-store'
import type { ReaderMark, SpecRecord, SpecStanding } from '../../../lib/spec-record'
import { SpecPanel } from '../../spec-panel/SpecPanel'
import { specRecord, standingOf } from '../../spec-panel/__tests__/spec-panel-fixtures'
import { KeptAgreements } from '../KeptAgreements'
import { resetFreshParts } from '../use-fresh-parts'
import { fakeSocket } from './fake-socket'
import { clock, eyes, intentHost, intentRecord, intentStanding, type IntentHost } from './intent-fixtures'

export type Answers = NonNullable<Parameters<typeof intentHost>[1]>
const AGREE = '/tickets/7/record/agree', UNDO = '/tickets/7/record/undo'

let see: ReturnType<typeof eyes> = () => undefined, time: ReturnType<typeof clock> | null = null
/** What the person has in sight, and the time that goes by without waiting for it. */
export const person = { see: (isInSight: boolean, part?: string): void => act(() => see(isInSight, part)), passes: (ms: number): void => time?.pass(ms) }
/** Nothing is known in this window, and the person is in front of it. */
export function begin(): void {
  specStandingStore.reset(); specChainsStore.reset(); specSummariesStore.reset(); agreementStore.reset(); cardDrafts.reset(); movedSpecs.reset(); cloudStore.reset(); resetFreshParts()
  fakeSocket.status('connected'); localStorage.clear()
  see = eyes(); time = clock()
}
export function end(): void { time?.reset(); vi.unstubAllGlobals() }

export const wait = (ms: number): Promise<void> => act(() => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
export const settled = (): Promise<void> => wait(20)
/** `conversationId`: the mission it is shown in; null: anywhere else. */
export const windowWith = (conversationId: string | null, more?: ReactNode): ReactNode => <><KeptAgreements /><SpecPanel projectId="p1" specId={7} conversationId={conversationId} />{more}</>
export async function card(initial: SpecStanding, answer?: Answers, conversationId: string | null = 'conv-1'): Promise<IntentHost> {
  const host = intentHost(initial, answer)
  render(windowWith(conversationId))
  await screen.findByTestId('spec-intent-card')
  return host
}
/** The host says that it changed. */
export async function becomes(host: IntentHost, next: SpecStanding): Promise<void> {
  host.now = next
  fakeSocket.send({ type: 'spec_record_updated', projectId: 'p1', ticketId: next.record.id, summary: next.summary })
  await settled()
}

/** Between two presses of a person there is a moment. */
export const press = (what: string | HTMLElement): void => { person.passes(1_000); fireEvent.click(typeof what === 'string' ? screen.getByTestId(what) : what) }
export function typeIn(where: string | HTMLTextAreaElement, text: string): HTMLTextAreaElement {
  const field = typeof where === 'string' ? screen.getByTestId<HTMLTextAreaElement>(where) : where
  act(() => field.focus())
  fireEvent.change(field, { target: { value: text } })
  return field
}
export const leave = (field: HTMLElement): void => act(() => field.blur())
/** Everything the person can read or correct now. */
export const onScreen = (): string => [document.body.textContent, ...[...document.querySelectorAll('textarea')].map((field) => field.value)].join('\n')
export const note = (): HTMLElement => screen.getByTestId('spec-intent-gesture-note')
export const state = (): string | null => screen.getByTestId('spec-panel').getAttribute('data-spec-state')

const bodies = (host: IntentHost, path: string): object[] => host.calls.filter((call) => call.path === path).map((call) => call.body as object)
/** What was agreed to, without the names of the presses. */
export const agreed = (host: IntentHost): unknown[] => bodies(host, AGREE).map((body) => ({ ...body, press: undefined }))
export const presses = (host: IntentHost): unknown[] => bodies(host, AGREE).map((body) => (body as { press?: string }).press)
export const takenBack = (host: IntentHost): unknown[] => bodies(host, UNDO)
/** What was asked of the host, by the end of its path. */
export const asked = (host: IntentHost): unknown[] => host.calls.map((call) => call.path.split('/').at(-1))

export const reading = { state: 'reading' as const, round: 1, startedAt: '' }
export const mark: ReaderMark = { id: 'M1', about: 'criterion', criterionId: 'C3', text: 'Nothing says what “says why” is.', state: 'open', at: '' }
export const beingRead = (over: Partial<SpecRecord> = {}, small = false): SpecStanding => intentStanding(intentRecord({ reading, ...over }), { stage: 'checking', small })
export const read = (over: Partial<SpecRecord> = {}, version = 'v2', small = false): SpecStanding => intentStanding(intentRecord(over), { version, small })
export const saved = (over: Partial<SpecRecord> = {}, standing: Partial<SpecStanding> = {}): SpecStanding => standingOf(specRecord({ ...intentRecord(), state: 'saved', savedAt: '1', criteria: intentRecord().criteria.map((criterion) => ({ ...criterion, accepted: true })), ...over }), standing)

/**
 * What the host does with the gesture when nothing stands in its way. One that nobody has read, or that is being read, it
 * keeps (`goesOn` is when it has been read), and it lets go of it when they think better of it.
 */
export function accepts(conversationId = 'conv-1'): Answers {
  return (call, host) => {
    if (call.path === UNDO && (call.body as { waiting?: true }).waiting) { host.now = { ...host.now, kept: null }; return undefined }
    if (call.path !== AGREE) return undefined
    const { then } = call.body as { then: 'live' | 'alone' | 'save' }
    if (['checking', 'unread'].includes(host.now.summary.intent?.stage ?? '')) {
      host.now = { ...host.now, kept: { then } }
      return { body: { record: host.now.record, summary: host.now.summary, kept: { then } } }
    }
    host.now = then === 'save' ? saved() : saved({ state: 'building', mode: then, conversationId })
    return { body: { record: host.now.record, summary: host.now.summary, agreed: { at: '', via: 'app', then }, ...(then === 'save' ? {} : { started: { mode: then, conversationId } }) } }
  }
}
/** It has been read and says the same: the host goes on with the yes it kept. */
export function goesOn(host: IntentHost, over: Partial<SpecRecord> = {}): Promise<void> {
  const then = host.now.kept?.then
  expect(then).toBeDefined()
  return becomes(host, then === 'save' ? saved(over) : saved({ state: 'building', mode: then, conversationId: 'conv-1', ...over }))
}
/** The same host, that writes what is corrected. */
export const writes = (then: Answers = accepts()): Answers => (call, host) => {
  if (call.path !== '/tickets/7/record/intent') return then(call, host)
  host.now = { ...read({ ...host.now.record, ...(call.body as object) }, 'v2'), kept: null }
  return undefined
}
