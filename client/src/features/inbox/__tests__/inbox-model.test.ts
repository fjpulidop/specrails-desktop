import { beforeEach, describe, expect, it } from 'vitest'
import {
  attentionCategoryOf, DISMISSALS_KEY, doneDismissal, groupByProject, inboxTarget, isDismissed, nextSnoozeExpiry, primaryLabelKey, readDismissals, readInboxSnapshot,
  snoozeDismissal, tomorrowMorning, writeDismissals, type InboxItem,
} from '../lib/inbox-model'
import { inboxItemRunState } from '../lib/inbox-run-state'

const NOW = new Date(2026, 9, 24, 15, 30, 0).getTime()
const item = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 'p1:delivery:12', projectId: 'p1', projectName: 'Alpha', kind: 'delivery', title: 'Add login', detail: null, at: '2026-10-24T10:00:00.000Z',
  version: 'delivery:word:h1', action: 'open-spec', subjectId: '12', conversationId: 'c1', specId: 12, delivery: { waits: 'word' }, ...over,
})

beforeEach(() => { localStorage.clear() })

describe('readInboxSnapshot', () => {
  it('keeps valid items and drops malformed ones without throwing', () => {
    const snap = readInboxSnapshot({ items: [item(), { id: 'x' }, null, item({ id: 'p1:bad', kind: 'nope' as never }), item({ id: 'p1:old', kind: 'review' as never, action: 'open-review' as never })], projects: [{ projectId: 'p1', projectName: 'Alpha', count: 1 }, 7], generatedAt: 'now' })
    expect(snap.items.map((i) => i.id)).toEqual(['p1:delivery:12'])
    expect(snap.items[0]).toMatchObject({ specId: 12, delivery: { waits: 'word' } })
    expect(snap.projects).toEqual([{ projectId: 'p1', projectName: 'Alpha', count: 1 }])
    expect(readInboxSnapshot(undefined).items).toEqual([])
  })

  it('reads what each kind carries, and drops an item its action cannot reach', () => {
    const wire = [
      { ...item({ id: 'p1:stopped:3', kind: 'stopped', subjectId: '3', specId: 3 }), stop: { rule: 'budget', reason: 'Spent the Spec limit' } },
      { ...item({ id: 'p1:amendment:3:a1', kind: 'amendment', subjectId: '3', specId: 3 }), amendment: { id: 'a1', change: 'edit', criterionId: 'c2', text: 'Works offline', reason: 'No network in tests' } },
      { ...item({ id: 'p1:intent:7', kind: 'intent', subjectId: '7', specId: 7 }), intent: { asks: 2 } },
      { ...item({ id: 'p1:intent:ch3', kind: 'intent', action: 'open-chain', subjectId: 'ch3', specId: undefined }), intent: { asks: 0 } },
      { ...item({ id: 'p1:chain:ch1', kind: 'chain', action: 'open-chain', subjectId: 'ch1', specId: 4 }), chain: { id: 'ch1', name: 'Checkout', standing: 'held', heldReason: 'conflict', current: 4, done: 1, total: 3 } },
      { ...item({ id: 'p1:limit:project:day', kind: 'limit', action: 'raise-limit', subjectId: 'project:day', conversationId: null, specId: undefined }), limit: { scope: 'project', period: 'day', limitUsd: 10, spentUsd: 12, resetsAt: '' } },
      { ...item({ id: 'p1:mission:k', kind: 'mission', action: 'open-mission', subjectId: 'k', specId: undefined }), card: { id: 'k:network-wait:0', kind: 'network-wait', provider: 'claude' } },
      { ...item({ id: 'p1:abandoned:5', kind: 'abandoned', subjectId: '5', specId: 5 }), computer: 'Tower' },
      { ...item({ id: 'p1:start:8', kind: 'start', subjectId: '8', specId: 8 }), start: { mode: 'live', reason: 'It has no commits.', code: 'repository_has_no_commits' } },
      { ...item({ id: 'p1:abandoned:ch2', kind: 'abandoned', action: 'open-chain', subjectId: 'ch2', specId: 6 }), computer: 'Tower' },
      { ...item({ id: 'p1:intent:8', kind: 'intent', subjectId: '8', specId: 8 }), intent: { asks: 0, lapsed: { then: 'live', at: '1', why: 'refused', reason: 'The disk is full.', code: 'unreadable' } } },
      { ...item({ id: 'p1:engine:claude', kind: 'engine', action: 'retry-engine', title: 'claude', subjectId: '9', specId: 9 }), engine: { of: 'claude', why: 'signin', command: 'claude auth login' } },
      { ...item({ id: 'p1:engine:git', kind: 'engine', action: 'retry-engine', title: 'git', subjectId: '9', specId: 9 }), engine: { of: 'git', why: 'signin' } },
      // An engine that says neither what it needs nor who waits for it: nothing to try.
      { ...item({ id: 'p1:bad-why', kind: 'engine', action: 'retry-engine', specId: 9 }), engine: { of: 'claude', why: 'quota' } },
      { ...item({ id: 'p1:bad-engine', kind: 'engine', action: 'retry-engine', subjectId: 'x', specId: undefined }), engine: { of: 'claude', why: 'engine' } },
      // A Spec item without a Spec, a chain without its chain, a card without its mission: nothing to open.
      item({ id: 'p1:bad-spec', subjectId: 'x', specId: undefined }),
      item({ id: 'p1:bad-chain', kind: 'chain', action: 'open-chain' }),
      { ...item({ id: 'p1:bad-card', kind: 'mission', action: 'open-mission', conversationId: null }), card: { id: 'k', kind: 'network-wait' } },
    ]
    const read = readInboxSnapshot({ items: wire }).items
    expect(read.map((i) => i.kind)).toEqual(['stopped', 'amendment', 'intent', 'intent', 'chain', 'limit', 'mission', 'abandoned', 'start', 'abandoned', 'intent', 'engine', 'engine'])
    expect(read[0].stop).toEqual({ rule: 'budget', reason: 'Spent the Spec limit' })
    const signedOut = { rule: 'noProgress', reason: 'It has no session.', code: 'signin' }
    expect(readInboxSnapshot({ items: [{ ...wire[0], stop: signedOut }] }).items[0].stop).toEqual(signedOut)
    expect(read[1].amendment).toMatchObject({ criterionId: 'c2', text: 'Works offline' })
    expect(read.slice(2, 4).map((i) => i.intent)).toEqual([{ asks: 2 }, { asks: 0 }])
    expect(read[4].chain).toEqual({ id: 'ch1', name: 'Checkout', standing: 'held', heldReason: 'conflict', current: 4, done: 1, total: 3 })
    const heldStart = { spec: 4, reason: 'It does not say where.', code: 'no-repository', details: ['4'] }
    expect(readInboxSnapshot({ items: [{ ...wire[4], chain: { ...read[4].chain, heldStart } }] }).items[0].chain?.heldStart).toEqual(heldStart)
    expect(read[5].limit).toMatchObject({ scope: 'project', period: 'day', limitUsd: 10, spentUsd: 12 })
    expect(read[6].card).toEqual({ id: 'k:network-wait:0', kind: 'network-wait', provider: 'claude' })
    expect(read.slice(7)).toMatchObject([{ computer: 'Tower', specId: 5 }, { specId: 8, start: { reason: 'It has no commits.', code: 'repository_has_no_commits' } }, { computer: 'Tower', specId: 6, action: 'open-chain' }, { intent: { asks: 0, lapsed: { why: 'refused', reason: 'The disk is full.', code: 'unreadable' } } }, { specId: 9, engine: { of: 'claude', why: 'signin', command: 'claude auth login' } }, { engine: { of: 'git', why: 'signin' } }])
  })
})

describe('what an item says it does', () => {
  it('labels the primary action, files the notification and picks the status', () => {
    expect(primaryLabelKey(item())).toBe('actions.openSpec')
    expect(primaryLabelKey(item({ kind: 'chain', action: 'open-chain' }))).toBe('actions.openChain')
    expect([primaryLabelKey(item({ kind: 'start' })), primaryLabelKey(item({ kind: 'start', action: 'open-chain' }))]).toEqual(['actions.openSpec', 'actions.openPlan'])
    expect(primaryLabelKey(item({ kind: 'limit', action: 'raise-limit' }))).toBe('actions.raiseCap')
    const engine = item({ kind: 'engine', action: 'retry-engine', engine: { of: 'claude', why: 'signin' } })
    expect([primaryLabelKey(engine), attentionCategoryOf(engine), inboxItemRunState(engine), inboxTarget(engine, 'agent')]).toEqual(['actions.retry', 'failed', 'blocked', null])
    expect(primaryLabelKey(item({ kind: 'mission', action: 'open-mission' }))).toBe('actions.openMission')
    expect(attentionCategoryOf(item())).toBe('review')
    expect(attentionCategoryOf(item({ kind: 'amendment' }))).toBe('question')
    expect(attentionCategoryOf(item({ kind: 'limit' }))).toBe('budget')
    expect(attentionCategoryOf(item({ kind: 'stopped' }))).toBe('failed')
    expect(attentionCategoryOf(item({ kind: 'abandoned' }))).toBe('failed')
    expect(inboxItemRunState(item())).toBe('review')
    expect(inboxItemRunState(item({ kind: 'amendment' }))).toBe('needs-input')
    expect([inboxItemRunState(item({ kind: 'abandoned' })), inboxItemRunState(item({ kind: 'start' }))]).toEqual(['blocked', 'blocked'])
    // An Intent, or a plan of several: it waits for them to agree, or first for an answer of theirs.
    const ready = item({ kind: 'intent', intent: { asks: 0 } }), asks = item({ kind: 'intent', action: 'open-chain', intent: { asks: 2 } })
    expect([ready, asks].map(primaryLabelKey)).toEqual(['actions.openIntent', 'actions.openPlan'])
    expect([ready, asks].map(attentionCategoryOf)).toEqual(['review', 'question'])
    expect([ready, asks].map(inboxItemRunState)).toEqual(['review', 'needs-input'])
    expect(inboxItemRunState(item({ kind: 'chain', chain: { id: 'c', name: 'C', standing: 'held', done: 0, total: 2 } }))).toBe('paused')
    expect(inboxItemRunState(item({ kind: 'chain', chain: { id: 'c', name: 'C', standing: 'stopped', done: 0, total: 2 } }))).toBe('blocked')
  })
})

describe('Snooze / Done', () => {
  it('a snooze hides until it lapses; Done hides while the state is unchanged', () => {
    const it1 = item()
    const snoozed = { [it1.id]: snoozeDismissal(it1, 'hour', NOW) }
    expect(isDismissed(it1, snoozed, NOW + 59 * 60_000)).toBe(true)
    expect(isDismissed(it1, snoozed, NOW + 61 * 60_000)).toBe(false)
    const done = { [it1.id]: doneDismissal(it1, NOW) }
    expect(isDismissed(it1, done, NOW + 40 * 86_400_000)).toBe(true)
  })

  it('reappears when the item state changes (new version), even if snoozed or done', () => {
    const it1 = item()
    const done = { [it1.id]: doneDismissal(it1, NOW) }
    const snoozed = { [it1.id]: snoozeDismissal(it1, 'tomorrow', NOW) }
    const changed = item({ version: 'delivery:word:h2' })
    expect(isDismissed(changed, done, NOW)).toBe(false)
    expect(isDismissed(changed, snoozed, NOW)).toBe(false)
  })

  it('is keyed per item id, so the same source id in two projects stays independent', () => {
    const a = item(), b = item({ id: 'p2:delivery:12', projectId: 'p2', projectName: 'Beta' })
    const done = { [a.id]: doneDismissal(a, NOW) }
    expect(isDismissed(a, done, NOW)).toBe(true)
    expect(isDismissed(b, done, NOW)).toBe(false)
  })

  it('"until tomorrow" is 08:00 the next local day', () => {
    const t = new Date(tomorrowMorning(NOW))
    expect([t.getDate(), t.getHours(), t.getMinutes()]).toEqual([25, 8, 0])
  })

  it('persists across reads, prunes old entries and survives corrupt storage', () => {
    const it1 = item()
    writeDismissals({ [it1.id]: doneDismissal(it1, NOW), old: { version: 'v', until: null, at: NOW - 40 * 86_400_000 } })
    const read = readDismissals(NOW)
    expect(Object.keys(read)).toEqual([it1.id])
    localStorage.setItem(DISMISSALS_KEY, '{not json')
    expect(readDismissals(NOW)).toEqual({})
  })

  it('knows when the next snooze lapses', () => {
    const it1 = item()
    expect(nextSnoozeExpiry({ [it1.id]: snoozeDismissal(it1, 'hour', NOW) }, NOW)).toBe(NOW + 3_600_000)
    expect(nextSnoozeExpiry({ [it1.id]: doneDismissal(it1, NOW) }, NOW)).toBeNull()
  })
})

describe('groupByProject / inboxTarget', () => {
  it('groups by project in first-seen (newest first) order', () => {
    const groups = groupByProject([item({ id: 'a1' }), item({ id: 'b1', projectId: 'p2', projectName: 'Beta' }), item({ id: 'a2' })])
    expect(groups.map((g) => [g.projectId, g.items.map((i) => i.id)])).toEqual([['p1', ['a1', 'a2']], ['p2', ['b1']]])
  })

  it('a Spec item opens its Spec panel: over its mission in Mission mode, over the board in Board mode', () => {
    expect(inboxTarget(item(), 'agent')).toEqual({ pathname: '/', search: '?mission=c1&spec=12', place: 'spec' })
    expect(inboxTarget(item({ conversationId: null }), 'agent')).toEqual({ pathname: '/', search: '?spec=12', place: 'spec' })
    expect(inboxTarget(item(), 'kanban')).toEqual({ pathname: '/', search: '?spec=12', place: 'spec' })
    // A chain opens in its mission; without one, the Spec it waits on.
    const chain = { id: 'ch1', name: 'Checkout', standing: 'stopped' as const, current: 4, done: 1, total: 3 }
    expect(inboxTarget(item({ kind: 'chain', action: 'open-chain', specId: null, chain }), 'agent')).toBeNull()
    expect(inboxTarget(item({ kind: 'chain', action: 'open-chain', specId: null, chain, conversationId: null }), 'agent')).toEqual({ pathname: '/', search: '?spec=4', place: 'spec' })
    expect(inboxTarget(item({ kind: 'limit', action: 'raise-limit', specId: null }), 'agent')).toBeNull()
  })
})
