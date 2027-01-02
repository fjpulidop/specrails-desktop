/**
 * Inbox → attention: when the projection gains an item version the person has
 * not been told about, announce it once through the app's attention pipeline
 * (an OS notification when away, a toast when the app is focused elsewhere,
 * nothing when its place is on screen). The first snapshot after startup is
 * recorded silently, so a restart never announces old news.
 */
import { useEffect, useRef, type MutableRefObject } from 'react'
import i18n from '../../../lib/i18n'
import { appAttention } from '../../../lib/attention/app-attention'
import type { AttentionCenter, AttentionEvent } from '../../../lib/attention/attention-center'
import type { AttentionCopy, AttentionCopyKind } from '../../../lib/attention/attention-copy'
import { isMissionOnScreen } from '../../../lib/attention/mission-screen'
import { isMainFocused } from '../../../lib/attention/window-focus'
import { INBOX_PARAM, SPEC_PARAM } from '../../../lib/places'
import { isBuiltAlone, worksAlone } from '../../specs/lib/works-alone'
import { inboxItemText, inboxItemTitle } from '../lib/inbox-item-text'
import { attentionCategoryOf, inboxItemKey, inboxSpecId, planAnnouncements, readAnnounced, writeAnnounced, type InboxItem } from '../lib/inbox-model'

/** The notification of an item: its kind as the title, then project · item · why, worded exactly like the inbox row. */
export function inboxAttentionText(item: InboxItem): { title: string; body: string } {
  const text = inboxItemText(item, i18n.t.bind(i18n))
  const parts = [item.projectName, text.title, text.detail].filter((part): part is string => !!part)
  return { title: text.kindLabel, body: parts.join(' · ') }
}

/** What the item is, for the return toast: its kind, project and title ("Alpha · Add login is ready for review"). */
export function inboxAttentionCopy(item: InboxItem): AttentionCopy {
  const kind: AttentionCopyKind = item.kind === 'amendment' ? 'question'
    : item.kind === 'intent' ? (item.intent?.asks ? 'question' : 'review')
    : item.kind === 'delivery' ? 'review'
    : item.kind === 'stopped' ? 'stopped'
    : item.kind === 'chain' ? (item.chain?.standing === 'held' ? 'held' : 'stopped')
    : item.kind === 'limit' ? 'paused'
    : item.kind === 'finished' ? 'done'
    : item.kind === 'left' ? 'paused'
    : 'generic'
  // A reached limit is about the project's spending, not one Spec.
  return { kind, project: item.projectName, subject: item.kind === 'limit' ? null : inboxItemTitle(item, i18n.t.bind(i18n)) }
}

/**
 * Is the item's own place (or the inbox) what the main window shows right now? A Spec item is on screen while its
 * Spec panel is open; a chain or a mission card is on screen with its mission (`isMissionOnScreen`, in the hook).
 */
export function inboxItemOnScreen(item: InboxItem, location: { pathname: string; search: string }): boolean {
  const params = new URLSearchParams(location.search)
  if (params.get(INBOX_PARAM) === '1') return true
  if (item.action !== 'open-spec') return false
  const specId = inboxSpecId(item)
  return specId !== null && params.get(SPEC_PARAM) === String(specId)
}

/**
 * What an item is about: of the same subject only one notice is given. A Spec that stopped, or that asks to change a criterion,
 * is named as in `useSpecNotifications`, which tells of it too. Every project numbers its own Specs and chains; a limit of the
 * whole app is one, whichever project tells of it, and so is an engine.
 */
function subjectOf(item: InboxItem, category: string): string {
  if (item.kind === 'stopped' || item.kind === 'amendment') return `${item.kind === 'stopped' ? 'stopped' : 'question'}:spec:${item.projectId}:${item.subjectId}`
  if (item.engine) return `${category}:engine:${item.engine.of}`
  return `${category}:${item.kind}:${item.limit?.scope === 'desktop' ? '' : `${item.projectId}:`}${item.subjectId}`
}

/** What came of something that works with nobody there. An Intent, and a Spec that is built live, are of whoever is doing them. */
const isOfNobody = (item: InboxItem): boolean => item.kind !== 'intent' && item.kind !== 'start'
  && (!['stopped', 'amendment', 'delivery', 'mission'].includes(item.kind) || isBuiltAlone(item.projectId, item.specId ?? undefined) || worksAlone(item.conversationId))

interface InboxAttentionInput {
  status: 'loading' | 'ready' | 'error'
  /** Every item of the last snapshot (snoozed / done included). */
  snapshot: InboxItem[]
  /** What the inbox shows (without the snoozed / done ones). */
  visible: InboxItem[]
  locationRef: MutableRefObject<{ pathname: string; search: string }>
  /** Where the return toast / a browser notification click leads for this item. */
  open: (item: InboxItem) => void
  center?: AttentionCenter
}

export function useInboxAttention({ status, snapshot, visible, locationRef, open, center = appAttention }: InboxAttentionInput): void {
  const seeded = useRef(false)
  const openRef = useRef(open)
  openRef.current = open
  const pending = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (status !== 'ready') return
    // An item answered or dismissed since (often in the mission's own window) is no longer
    // waiting: it must not come back in the return toast.
    const stillVisible = new Set(visible.map((item) => `inbox:${inboxItemKey(item)}`))
    for (const key of pending.current) if (!stillVisible.has(key)) center.forget(key)
    pending.current = stillVisible
    const now = Date.now()
    const { announce, ledger } = planAnnouncements(readAnnounced(now), snapshot, visible, !seeded.current, now)
    seeded.current = true
    writeAnnounced(ledger)
    for (const item of announce) {
      // It is told once, before its hour, by who knows when there is still time (the schedule).
      if (item.kind === 'missing') continue
      const { title, body } = inboxAttentionText(item)
      const category = attentionCategoryOf(item)
      const event: AttentionEvent = {
        key: `inbox:${inboxItemKey(item)}`,
        subjectKey: subjectOf(item, category),
        category,
        projectId: item.projectId,
        title,
        body,
        alone: isOfNobody(item),
        // Its own place in the main window, or the mission it belongs to (main window or its own window).
        isOnScreen: (focus) => (isMainFocused(focus) && inboxItemOnScreen(item, locationRef.current))
          || (!!item.conversationId && isMissionOnScreen(item.conversationId, focus)),
        open: () => openRef.current(item),
        copy: inboxAttentionCopy(item),
      }
      void center.dispatch(event)
    }
  }, [status, snapshot, visible, locationRef, center])
}
