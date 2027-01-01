import { publishMissionScreen } from '../../../lib/attention/mission-screen'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { MutableRefObject } from 'react'
import {
  ANNOUNCED_KEY, SEEN_KEY, attentionCategoryOf, inboxItemKey, isUnseen, markSeen, markUnseen, planAnnouncements, readAnnounced,
  readSeenMarks, unseenCount, writeSeenMarks, type InboxItem,
} from '../lib/inbox-model'
import { inboxAttentionCopy, inboxAttentionText, inboxItemOnScreen, useInboxAttention } from '../hooks/useInboxAttention'
import type { AttentionCenter, AttentionEvent } from '../../../lib/attention/attention-center'
import { specAttention } from '../../specs/hooks/useSpecNotifications'
import type { SpecSummary } from '../../specs/lib/spec-record'

const DAY = 24 * 60 * 60 * 1000
const mk = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 'p1:delivery:12', projectId: 'p1', projectName: 'Alpha', kind: 'delivery', title: 'Add login', detail: null,
  at: new Date().toISOString(), version: 'delivery:word:h1', action: 'open-spec', subjectId: '12', conversationId: 'c1', specId: 12, delivery: { waits: 'word' }, ...over,
})

beforeEach(() => localStorage.clear())

describe('unseen model', () => {
  it('a version is unseen until marked; a new version is unseen again', () => {
    const item = mk()
    let marks = markSeen({}, [item], 1_000)
    expect(isUnseen(item, marks)).toBe(false)
    expect(isUnseen({ ...item, version: 'delivery:word:h2' }, marks)).toBe(true)
    marks = markUnseen(marks, item)
    expect(isUnseen(item, marks)).toBe(true)
  })

  it('markSeen keeps the object when nothing changes, and renews an old mark of an item still there', () => {
    const item = mk()
    const marks = markSeen({}, [item], 1_000)
    expect(markSeen(marks, [item], 2_000)).toBe(marks)
    expect(markSeen(marks, [item], 1_000 + 8 * DAY)[item.id].at).toBe(1_000 + 8 * DAY)
  })

  it('persists per viewer and prunes marks older than 30 days', () => {
    const now = Date.now()
    writeSeenMarks({ a: { version: 'v', at: now }, old: { version: 'v', at: now - 31 * DAY } })
    expect(Object.keys(readSeenMarks(now))).toEqual(['a'])
    localStorage.setItem(SEEN_KEY, 'not json')
    expect(readSeenMarks(now)).toEqual({})
  })

  it('the badge number leaves out muted projects', () => {
    const items = [mk(), mk({ id: 'p2:q', projectId: 'p2' })]
    expect(unseenCount(items, {})).toBe(2)
    expect(unseenCount(items, {}, ['p2'])).toBe(1)
    expect(unseenCount(items, markSeen({}, items, 1))).toBe(0)
  })
})

describe('announcements plan', () => {
  const a = mk({ id: 'a' })
  const b = mk({ id: 'b' })

  it('the first snapshot after startup is recorded silently', () => {
    const { announce, ledger } = planAnnouncements({}, [a, b], [a, b], true, 1)
    expect(announce).toEqual([])
    expect(Object.keys(ledger)).toEqual([inboxItemKey(a), inboxItemKey(b)])
  })

  it('afterwards each new key is announced once; a new version counts as new', () => {
    const seeded = planAnnouncements({}, [a], [a], true, 1).ledger
    const second = planAnnouncements(seeded, [a, b], [a, b], false, 2)
    expect(second.announce).toEqual([b])
    expect(planAnnouncements(second.ledger, [a, b], [a, b], false, 3).announce).toEqual([])
    const bumped = { ...a, version: 'delivery:word:h2' }
    expect(planAnnouncements(second.ledger, [bumped, b], [bumped, b], false, 4).announce).toEqual([bumped])
  })

  it('a snoozed / done new key is recorded but not announced', () => {
    const { announce, ledger } = planAnnouncements({}, [a], [], false, 1)
    expect(announce).toEqual([])
    expect(inboxItemKey(a) in ledger).toBe(true)
  })

  it('returns the same ledger object when nothing changes', () => {
    const ledger = planAnnouncements({}, [a], [a], true, 1).ledger
    expect(planAnnouncements(ledger, [a], [a], false, 2).ledger).toBe(ledger)
  })
})

describe('attention category of an item', () => {
  it('maps kinds: an answer owed is a question, a delivery a review, a limit a spending signal', () => {
    expect(attentionCategoryOf(mk({ kind: 'amendment' }))).toBe('question')
    expect(attentionCategoryOf(mk({ kind: 'mission' }))).toBe('question')
    expect(attentionCategoryOf(mk({ kind: 'delivery' }))).toBe('review')
    expect(attentionCategoryOf(mk({ kind: 'limit' }))).toBe('budget')
    expect(attentionCategoryOf(mk({ kind: 'stopped' }))).toBe('failed')
    expect(attentionCategoryOf(mk({ kind: 'chain' }))).toBe('failed')
    expect(attentionCategoryOf(mk({ kind: 'stopped' }))).toBe('failed')
  })
})

describe('inbox item text and place', () => {
  it('names the kind, the project, the item and the plain cause', () => {
    expect(inboxAttentionText(mk())).toEqual({ title: 'Ready: waits for your word', body: 'Alpha · Add login' })
    expect(inboxAttentionText(mk({ kind: 'stopped', detail: 'The Spec limit was spent' }))).toEqual({ title: 'Spec stopped', body: 'Alpha · Add login · The Spec limit was spent' })
  })

  it('words the return toast by what the item is: kind, project and title', () => {
    expect(inboxAttentionCopy(mk())).toEqual({ kind: 'review', project: 'Alpha', subject: 'Add login' })
    expect(inboxAttentionCopy(mk({ kind: 'amendment' })).kind).toBe('question')
    expect(inboxAttentionCopy(mk({ kind: 'intent', intent: { asks: 0 } })).kind).toBe('review')
    expect(inboxAttentionCopy(mk({ kind: 'intent', intent: { asks: 1 } })).kind).toBe('question')
    expect(inboxAttentionCopy(mk({ kind: 'stopped' })).kind).toBe('stopped')
    expect(inboxAttentionCopy(mk({ kind: 'chain', chain: { id: 'c', name: 'C', standing: 'stopped', done: 0, total: 2 } })).kind).toBe('stopped')
    expect(inboxAttentionCopy(mk({ kind: 'chain', chain: { id: 'c', name: 'C', standing: 'held', done: 0, total: 2 } })).kind).toBe('held')
    expect(inboxAttentionCopy(mk({ kind: 'mission' })).kind).toBe('generic')
    // An engine has not stopped: it waits for them.
    expect(inboxAttentionCopy(mk({ kind: 'engine', title: 'Claude', engine: { of: 'claude', why: 'signin' } }))).toEqual({ kind: 'generic', project: 'Alpha', subject: 'Claude' })
    // A reached limit is about the project's spending, not one Spec.
    const limit = { scope: 'project', period: 'day', limitUsd: 5, spentUsd: 5.1, resetsAt: '' } as const
    expect(inboxAttentionCopy(mk({ kind: 'limit', action: 'raise-limit', limit }))).toEqual({ kind: 'paused', project: 'Alpha', subject: null })
  })

  it('on screen when the inbox is open or the item\'s Spec panel is shown', () => {
    const item = mk()
    expect(inboxItemOnScreen(item, { pathname: '/', search: '?inbox=1' })).toBe(true)
    expect(inboxItemOnScreen(item, { pathname: '/', search: '?mission=c1&spec=12' })).toBe(true)
    expect(inboxItemOnScreen(item, { pathname: '/', search: '?spec=13' })).toBe(false)
    expect(inboxItemOnScreen(item, { pathname: '/', search: '?mission=c1' })).toBe(false)
    expect(inboxItemOnScreen(mk({ kind: 'limit', action: 'raise-limit' }), { pathname: '/', search: '' })).toBe(false)
  })
})

describe('useInboxAttention', () => {
  const ref = <T,>(current: T) => ({ current }) as MutableRefObject<T>

  function setup() {
    const events: AttentionEvent[] = []
    const center: AttentionCenter = { dispatch: vi.fn(async (event: AttentionEvent) => { events.push(event); return 'notify' as const }), takeAway: () => [], forget: vi.fn() }
    const open = vi.fn()
    const props = (snapshot: InboxItem[], visible = snapshot, status: 'loading' | 'ready' | 'error' = 'ready') => ({
      status, snapshot, visible, open, center, locationRef: ref({ pathname: '/', search: '' }),
    })
    return { events, open, props }
  }

  it('seeds silently, then announces a new item once with its category, subject and way back', () => {
    const { events, open, props } = setup()
    const first = mk({ id: 'a' })
    const { rerender } = renderHook((p) => useInboxAttention(p), { initialProps: props([], [], 'loading') })
    rerender(props([first]))
    expect(events).toEqual([])
    const second = mk({ id: 'b', kind: 'amendment', subjectId: '4', specId: 4, title: 'Checkout', detail: 'No network in the tests', projectId: 'p2', projectName: 'Beta' })
    rerender(props([first, second]))
    rerender(props([first, second]))
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ category: 'question', projectId: 'p2', subjectKey: 'question:spec:p2:4', title: 'Change to a criterion asked', body: 'Beta · Checkout · No network in the tests', copy: { kind: 'question', project: 'Beta', subject: 'Checkout' } })
    events[0].open?.()
    expect(open).toHaveBeenCalledWith(second)
    expect(JSON.parse(localStorage.getItem(ANNOUNCED_KEY)!)).toHaveProperty([inboxItemKey(second)])
  })

  it('names a Spec as its own notice does, so that one of the two is heard, and apart from the same number of another project', () => {
    const { events, props } = setup()
    const { rerender } = renderHook((p) => useInboxAttention(p), { initialProps: props([]) })
    const subjects = (items: InboxItem[]): string[] => { rerender(props(items)); return events.splice(0).map((event) => event.subjectKey!) }
    const spec: SpecSummary = { id: 12, state: 'building', mode: 'alone', title: 'Add login', criteria: { total: 1, accepted: 1, proven: 0, judgement: 0 }, decisions: 0, amendments: { applied: 0, pending: 0 }, marks: 0, findings: { open: 0, blocking: 0 } }
    const own = (now: Partial<SpecSummary>): string => specAttention(spec, { ...spec, ...now }, 'p1', 'Alpha')!.subjectKey!
    expect(subjects([mk({ id: 's', kind: 'stopped' })])).toEqual([own({ state: 'stopped', stop: { rule: 'budget', reason: 'r', at: 't' } })])
    expect(subjects([mk({ id: 'q', kind: 'amendment' })])).toEqual([own({ amendments: { applied: 0, pending: 1 } })])
    for (const kind of ['stopped', 'amendment', 'delivery', 'chain'] as const) {
      expect(new Set(subjects(['p1', 'p2'].map((projectId) => mk({ id: `${projectId}:${kind}:1`, projectId, kind })))).size, kind).toBe(2)
    }
    // Every project tells of the limit of the whole app: it is one.
    const limit = (scope: 'project' | 'desktop') => ['p1', 'p2'].map((projectId) => mk({ id: `${projectId}:limit:${scope}`, projectId, kind: 'limit', subjectId: `${scope}:day`, limit: { scope, period: 'day', limitUsd: 5, spentUsd: 5, resetsAt: '2026-12-26T00:00:00.000Z' } }))
    expect(new Set(subjects(limit('desktop'))).size).toBe(1)
    expect(new Set(subjects(limit('project'))).size).toBe(2)
  })

  it('announces once what an engine needs, whichever Spec of whichever project asks for it, and again when it is needed anew', () => {
    const { events, props } = setup()
    const { rerender } = renderHook((p) => useInboxAttention(p), { initialProps: props([]) })
    const asks = (over: Partial<InboxItem> = {}): InboxItem => mk({ id: 'p1:engine:claude', kind: 'engine', action: 'retry-engine', title: 'Claude', version: 'engine:signin:22:40', engine: { of: 'claude', why: 'signin', command: 'claude auth login' }, ...over })
    rerender(props([asks()]))
    expect(events).toMatchObject([{ category: 'failed', subjectKey: 'failed:engine:claude', title: 'Sign-in needed' }])
    // The Spec that asked is over: one of another project asks for the same.
    rerender(props([asks({ id: 'p2:engine:claude', projectId: 'p2', projectName: 'Beta', subjectId: '4', specId: 4 })]))
    expect(events).toHaveLength(1)
    rerender(props([asks({ version: 'engine:signin:03:10' })]))
    expect(events).toHaveLength(2)
  })

  it('tells once what a list left for the person, and again only when there is more of it', () => {
    const left = (count: number, halfway = 0): InboxItem[] => [mk({
      id: 'p1:left:g1', kind: 'left', version: `left:over:${count}:${halfway}`, action: 'open-schedule', subjectId: 'g1', delivery: undefined,
      schedule: { groupId: 'g1', startsAt: '', endsAt: '', why: 'over', count, halfway },
    })]
    let ledger = {}
    const told = (items: InboxItem[]): number => { const next = planAnnouncements(ledger, items, items, false, 1_000); ledger = next.ledger; return next.announce.length }
    expect([told(left(2, 1)), told(left(1, 1)), told(left(2, 1)), told(left(3, 1))]).toEqual([1, 0, 0, 1])
  })

  it('a restart (a new session) never announces what was already there', () => {
    const first = setup()
    const a = mk({ id: 'a' })
    const b = mk({ id: 'b' })
    const view = renderHook((p) => useInboxAttention(p), { initialProps: first.props([a]) })
    view.rerender(first.props([a, b]))
    expect(first.events).toHaveLength(1)
    view.unmount()
    const next = setup()
    const c = mk({ id: 'c' })
    renderHook((p) => useInboxAttention(p), { initialProps: next.props([a, b, c]) })
    expect(next.events).toEqual([])
    expect(Object.keys(readAnnounced())).toContain(inboxItemKey(c))
  })

  it('an item whose mission is in front of the person (main window or its own window) is on screen', () => {
    const { events, props } = setup()
    const { rerender } = renderHook((p) => useInboxAttention(p), { initialProps: props([]) })
    rerender(props([mk({ id: 'q', kind: 'amendment', conversationId: 'm1' })]))
    const event = events[0]
    publishMissionScreen({ uiMode: 'agent', pathname: '/', activeId: 'm2', primaryVisible: true, splitIds: [], chatOpen: false, detached: new Map([['m1', 'mission-m1']]) })
    expect(event.isOnScreen?.({ appFocused: true, label: 'mission-m1' })).toBe(true)
    expect(event.isOnScreen?.({ appFocused: true, label: 'main' })).toBe(false)
    publishMissionScreen({ uiMode: 'agent', pathname: '/', activeId: 'm1', primaryVisible: true, splitIds: [], chatOpen: false, detached: new Map() })
    expect(event.isOnScreen?.({ appFocused: true, label: 'main' })).toBe(true)
    publishMissionScreen(null)
  })

  it('an item answered or dismissed since is forgotten for the return toast', () => {
    const { props } = setup()
    const center = props([]).center
    const a = mk({ id: 'a' }), b = mk({ id: 'b' })
    const { rerender } = renderHook((p) => useInboxAttention(p), { initialProps: props([a, b]) })
    rerender(props([a, b], [a]))
    expect(center.forget).toHaveBeenCalledWith(`inbox:${inboxItemKey(b)}`)
    expect(center.forget).not.toHaveBeenCalledWith(`inbox:${inboxItemKey(a)}`)
  })
})
