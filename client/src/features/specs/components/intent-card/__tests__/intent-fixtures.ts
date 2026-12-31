// An Intent as an agent presents it, the ways it can stand, and a host that keeps it.

import { vi } from 'vitest'
import { untouchedQuestions, type IntentView, type SpecRecord, type SpecStanding } from '../../../lib/spec-record'
import { fakeServer, specRecord, standingOf, type Call } from '../../spec-panel/__tests__/spec-panel-fixtures'

const NOW = '2026-12-18T10:00:00.000Z'

export const intentRecord = (over: Partial<SpecRecord> = {}): SpecRecord => specRecord({
  state: 'intent', savedAt: undefined, title: 'Export the customers',
  problem: 'Every Monday somebody copies the list by hand to send the newsletter.',
  outcome: 'From Customers, one press downloads a file with the customers in front of you, ready to open in a spreadsheet.',
  criteria: [
    { id: 'C1', text: 'With 2 active customers and 1 archived, and the list on Active, the file has 2 rows and the header.', kind: 'checkable', accepted: false, proposedBy: 'agent', shown: 'Set the list to Active, press Export and open the file: 2 rows.' },
    { id: 'C2', text: 'A name with a comma or an accent (Núñez, Ana) arrives whole, in one cell.', kind: 'checkable', accepted: false, proposedBy: 'agent', shown: 'Add “Núñez, Ana”, export and open the file: her name is in one cell.' },
    { id: 'C3', text: 'With no customer in the list, Export is off and says why.', kind: 'checkable', accepted: false, proposedBy: 'agent' },
    { id: 'C4', text: 'It looks like the rest of the screen.', kind: 'judgement', accepted: false, proposedBy: 'agent' },
  ],
  constraints: ['No new dependency.'], outOfScope: ['The Excel format (.xlsx).', 'Exporting the orders.'],
  decisions: [
    { id: 'D1', text: 'The button goes at the top, beside the search.', reason: 'Orders has its own there, and people already look for it in that place.', at: NOW, by: 'agent', defining: true, otherwise: { text: 'It goes in the menu of the three dots.' } },
    { id: 'D2', text: 'The file is named with the day: customers-2026-12-18.csv.', reason: 'It is how the orders are named.', at: NOW, by: 'agent', defining: true },
  ],
  seeing: 'Open Customers, leave only the active ones, press Export and open the file in your spreadsheet.',
  found: {
    at: NOW, today: 'The list asks for 50 customers at a time and filters them on the server. Nothing exports them.',
    places: [{ path: 'src/customers/CustomerList.tsx', symbol: 'CustomerList', why: 'the list, its filter and its search' }, { path: 'server/routes/customers.ts', symbol: 'listCustomers', why: 'answers the filtered list' }],
    reuse: ['src/lib/csv.ts writes the file of the orders.'], commands: ['npm test'],
  },
  reading: { state: 'done', round: 1, startedAt: NOW, endedAt: NOW },
  ...over,
})
/** The question of the example: the recommended answer writes a criterion, and the other one says a danger. */
export const separator = (over: object = {}) => ({
  question: 'What separates the columns?', changes: 'With a comma, a spreadsheet in Spanish opens everything in one column.',
  options: [
    { text: 'Semicolon', recommended: true as const, criteria: [{ text: 'The file opens in columns in a spreadsheet in Spanish.', shown: 'Open the file with the computer in Spanish: each value is in its own column.' }] },
    { text: 'Comma', careful: 'whoever opens it in Spanish will see it all in one column.', criteria: [{ text: 'The file opens in columns in a spreadsheet in English.' }] },
  ], ...over,
})
export const archived = (over: object = {}) => ({ question: 'Do the archived customers go in the file?', changes: 'With 2 active and 1 archived, the file has 2 rows, or 3.', options: [{ text: 'Only what is in the list' }, { text: 'All of them' }], ...over })

/** How the server answers that this Intent stands: read and ready, unless the test says otherwise. */
export function intentStanding(record: SpecRecord, view: Partial<IntentView> = {}, over: Partial<SpecStanding> = {}): SpecStanding {
  const standing = standingOf(record, over)
  return { ...standing, summary: { ...standing.summary, intent: { stage: 'ready', asks: untouchedQuestions(record).length, small: false, looked: true, version: 'v1', ...view } } }
}

/** Where the Intent of a test lives: what it is now, and everything that was asked of it. */
export interface IntentHost { now: SpecStanding; calls: Call[] }
type Answer = { status?: number; body?: unknown }
/** `answer` changes what the host holds, or answers something else; by itself, what is done to an Intent answers how it stands now. */
export function intentHost(initial: SpecStanding, answer: (call: Call, host: IntentHost) => Answer | void = () => undefined): IntentHost {
  const host: IntentHost = { now: initial, calls: [] }
  host.calls = fakeServer(() => host.now, (call) => answer(call, host) ?? (call.path.startsWith(`/tickets/${initial.record.id}/record/`) ? { body: { record: host.now.record, summary: host.now.summary } } : undefined)).calls
  return host
}

/**
 * What the person has in sight. What it returns says whether the card is in front of them or, with a `part` (a selector),
 * whether only that is.
 */
export function eyes(): (isInSight: boolean, part?: string) => void {
  const open = new Set<Eye>(), hidden = new Set<string>()
  let isInFront = true
  class Eye {
    private readonly watched = new Set<Element>()
    constructor(private readonly tell: IntersectionObserverCallback) {}
    look(): void { for (const each of this.watched) this.say(each) }
    observe(each: Element): void { open.add(this); this.watched.add(each); this.say(each) }
    unobserve(each: Element): void { this.watched.delete(each) }
    disconnect(): void { open.delete(this); this.watched.clear() }
    private say(target: Element): void {
      const is = isInFront && ![...hidden].some((part) => target.closest(part))
      this.tell([{ target, isIntersecting: is, intersectionRatio: is ? 1 : 0, intersectionRect: { height: is ? 20 : 0 }, rootBounds: { height: 800 } } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }
  }
  vi.stubGlobal('IntersectionObserver', Eye)
  return (isInSight, part) => {
    if (part === undefined) isInFront = isInSight
    else if (isInSight) hidden.delete(part)
    else hidden.add(part)
    for (const eye of [...open]) eye.look()
  }
}

/** Time goes on for what looks at the clock, and nobody waits for it. `reset` puts it back. */
export function clock(): { pass: (ms: number) => void; reset: () => void } {
  const real = Date.now
  let ahead = 0
  Date.now = () => real() + ahead
  return { pass: (ms) => { ahead += ms }, reset: () => { Date.now = real } }
}
