import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { appAttention } from '../../../lib/attention/app-attention'
import { requestOpenMission } from '../../../lib/mission-events'
import { notifyError } from '../../../lib/notify-error'
import { useTellRefusal } from '../components/spec-panel/spec-actions'
import { agreementStore, changedMeanwhile, newPress, whatNow, type Agreeable, type AgreedId, type Agreement, type Press, type Started } from '../lib/agreement-store'
import { cardDrafts } from '../lib/card-drafts'
import { cardSays, planSays, type CardSays } from '../lib/intent-card'
import { movedSpecs } from '../lib/moved-specs'
import { notStartedWords } from '../lib/refusal-words'
import { specChainsStore } from '../lib/spec-chains-store'
import type { AgreedNext, LapsedYes, NotStartedWhy, SpecState } from '../lib/spec-record'
import { SpecRefusal, specApi, type AgreeAnswer, type AgreeInput } from '../lib/spec-record-api'
import { specStandingStore } from '../lib/spec-standing-store'
import { isSpecChainUpdated } from './useSpecChains'
import { isSpecRecordUpdated } from './useSpecSummaries'

/** `stopped`: nothing was done, and the card says why. `failed`: nothing was done, and the person was told. */
export type AgreeResult = 'done' | 'stopped' | 'failed'

/** What one yes agrees to, as this window knows it. */
interface Subject {
  /** Reads it again. `unread`: some of it could not be read, and what is known of that is of before. */
  refresh: () => Promise<'read' | 'unread' | 'gone'>
  now: () => Agreeable | null
  /** The yes that Specrails holds of it, wherever they gave it. */
  held: () => { then: AgreedNext } | null
  /** One that Specrails held and that did not go ahead. */
  lapsed: () => LapsedYes | null
  /** Something they changed in it could not be written, and waits for them. */
  isUnwritten: () => boolean
  /** Where it went on, once there is nothing left to agree to. Null: it is still on its way there. */
  went: (then: AgreedNext) => { started?: Started; notStarted?: NotStartedWhy } | null
  about: () => { title: string; conversationId?: string; updatedAt: string } | null
  agree: (input: AgreeInput) => Promise<Pick<AgreeAnswer, 'kept' | 'started' | 'notStarted'>>
  /** Takes back the yes that waits there. One that has gone on already stays as it is. */
  takeBack: () => Promise<void>
}
const HAS_STARTED: readonly (SpecState | undefined)[] = ['building', 'stopped', 'delivered']
function intentOf(projectId: string, id: number): Subject {
  const standing = () => specStandingStore.read(projectId, id).standing
  return {
    refresh: async () => {
      await specStandingStore.refresh(projectId, id)
      const { error } = specStandingStore.read(projectId, id)
      return !error ? 'read' : error instanceof SpecRefusal && error.status === 404 ? 'gone' : 'unread'
    },
    now: () => { const now = standing(), view = now?.summary.intent; return now?.record.state === 'intent' && view ? { view, says: cardSays(now.record), walks: now.record.autoCheck?.state === 'running' } : null },
    held: () => standing()?.kept ?? null,
    lapsed: () => standing()?.lapsed ?? null,
    isUnwritten: () => cardDrafts.hasFailed(projectId, id),
    went: (then) => {
      const record = standing()?.record
      if (record && HAS_STARTED.includes(record.state)) return { started: { mode: record.mode ?? 'live', conversationId: record.conversationId } }
      return record?.state === 'saved' && then !== 'save' && !record.notStarted ? null : {}
    },
    about: () => standing()?.record ?? null,
    agree: (input) => specApi.agree(projectId, id, input),
    takeBack: async () => specStandingStore.apply(projectId, id, { ...await specApi.undoAgree(projectId, id, { waiting: true }), kept: null, lapsed: null }),
  }
}
function planOf(projectId: string, id: string): Subject {
  const chain = () => specChainsStore.read(projectId).find((each) => each.id === id), steps = () => (chain()?.members ?? []).map((member) => member.id)
  const recordOf = (spec: number) => specStandingStore.read(projectId, spec).standing?.record
  return {
    refresh: async () => {
      if (!await specChainsStore.reload(projectId)) return 'unread'
      await Promise.all(steps().map((step) => specStandingStore.refresh(projectId, step)))
      return !chain() ? 'gone' : steps().some((step) => specStandingStore.read(projectId, step).error) ? 'unread' : 'read'
    },
    now: () => {
      const now = chain(), intents = (now?.members ?? []).filter(({ state }) => state === 'intent')
      return now?.intent && intents.length ? { view: now.intent, says: planSays(steps(), cardSays(...intents.flatMap((member) => recordOf(member.id) ?? []))), walks: now.autoCheck?.state === 'running' } : null
    },
    held: () => chain()?.kept ?? null,
    lapsed: () => chain()?.lapsed ?? null,
    isUnwritten: () => steps().some((step) => cardDrafts.hasFailed(projectId, step)),
    went: (then) => {
      const now = chain(), records = steps().map(recordOf), notStarted = records.find((record) => record?.state === 'saved' && record.notStarted)?.notStarted
      // Built with them, it is its first step that has started, in its conversation.
      const live = records.find((record) => record?.mode === 'live' && HAS_STARTED.includes(record.state))
      if (now && now.state !== 'draft') return { started: live ? { mode: 'live', conversationId: live.conversationId } : { mode: 'alone' } }
      return !now || then === 'save' ? {} : notStarted ? { notStarted } : null
    },
    about: () => { const now = chain(); return now ? { title: now.name, conversationId: now.conversationId, updatedAt: now.updatedAt } : null },
    agree: (input) => specApi.agreeChain(projectId, id, input),
    takeBack: async () => specChainsStore.apply(projectId, id, (await specApi.undoPlan(projectId, id, { waiting: true })).chain),
  }
}
const subjectOf = (projectId: string, id: AgreedId): Subject => typeof id === 'number' ? intentOf(projectId, id) : planOf(projectId, id)

/** What a refusal leaves standing on the card, or null when it is one to tell like any other. */
function inTheWay(error: SpecRefusal, press: Press): Agreement | null {
  switch (error.code) {
    case 'changed-since': return { state: 'changed', at: Date.now() }
    case 'not-sufficient': return { state: 'marks', at: Date.now() }
    case 'auto-checking': return { ...press, state: 'kept' }
    case 'to-decide': return error.needs ? { state: 'decide', then: press.then, seen: press.seen, by: press.by, needs: error.needs } : null
    default: return null
  }
}
/** What stands of a press after it was looked at. When what it was about has stayed in its mission, there is nothing to remember of where it went. */
function settle(projectId: string, id: AgreedId, agreement: Agreement | null): void {
  const mission = subjectOf(projectId, id).about()?.conversationId
  if (mission && movedSpecs.read(projectId, mission) === id) movedSpecs.set(projectId, mission, null)
  agreementStore.set(projectId, id, agreement)
}

/** Whoever shows a Spec hears where it went on. An Intent keeps in its record why it could not start, and says it on its panel; a plan says it here. */
function useWentOn(): (projectId: string, id: AgreedId, where: NonNullable<ReturnType<Subject['went']>>) => void {
  const { t } = useTranslation('specPanel')
  return useCallback((projectId, id, { started, notStarted }) => {
    if (typeof id === 'number') agreementStore.tellDone(projectId, id, started)
    else if (notStarted) notifyError(t('card.notStarted', { reason: notStartedWords(t, notStarted) }), { id: `spec-agree:${id}`, duration: 15_000 })
  }, [t])
}

/** `waits`: not yet, and it goes on waiting here. `asks`: something came up that is theirs to say first. `unread`: how it stands could not be read. `gone`: there was nothing left to agree to. */
type Sent = AgreeResult | 'waits' | 'asks' | 'unread' | 'gone'
/** Sends a press, if it still says what they had seen. `isStill`: they have not taken it back meanwhile, nor begun to change something. */
function useSend(): (projectId: string, id: AgreedId, given: Press, isStill?: () => boolean) => Promise<Sent> {
  const tell = useTellRefusal(), wentOn = useWentOn()
  return useCallback(async (projectId, id, given, isStill = () => true) => {
    const subject = subjectOf(projectId, id), { press, then, seen, decided } = given, is = await subject.refresh()
    if (!isStill()) return 'waits'
    if (is === 'unread') return 'unread'
    const now = is === 'gone' ? null : subject.now(), next = whatNow(given, now)
    if (now && subject.isUnwritten()) { settle(projectId, id, { state: 'unwritten', at: Date.now() }); return 'stopped' }
    if (next === 'wait') { if (agreementStore.read(projectId, id)?.state !== 'kept') agreementStore.set(projectId, id, { ...given, state: 'kept' }); return 'waits' }
    if (next !== 'send') {
      settle(projectId, id, next === 'changed' ? changedMeanwhile(seen, now) : next === 'marks' ? { state: 'marks', at: Date.now() } : null)
      return next === 'drop' ? 'gone' : next === 'ask' ? 'asks' : 'stopped'
    }
    agreementStore.set(projectId, id, { ...given, state: 'sending' })
    // The mission of an Intent goes on showing it wherever it is built, from the moment it leaves. A plan stays in its own.
    const mission = typeof id === 'number' ? subject.about()?.conversationId : undefined
    if (mission) movedSpecs.set(projectId, mission, id as number)
    const outcome = await agreementStore.inTurn(projectId, id, async (): Promise<{ answer?: Awaited<ReturnType<Subject['agree']>>; leaves: Agreement | null }> => {
      try {
        const answer = await subject.agree({ then, seen: now!.view.version, press, ...(decided ? { decided } : {}) })
        if (!answer.kept) return { answer, leaves: null }
        // They have begun to write something else meanwhile: it comes back before that gets there.
        const isBack = agreementStore.isChanging(projectId, id) && await subject.takeBack().then(() => true, () => false)
        return { answer, leaves: { ...given, ...(isBack ? { press: newPress(), state: 'kept' } : { state: 'left' }) } }
      } catch (error) {
        const leaves = error instanceof SpecRefusal ? inTheWay(error, given) : null
        if (!leaves) tell('agree', error)
        return { leaves }
      }
    })
    if (outcome.answer?.kept) { agreementStore.set(projectId, id, outcome.leaves); return 'done' }
    // What it says now is on the screen before the gesture can be pressed again.
    await subject.refresh()
    settle(projectId, id, outcome.leaves?.state === 'changed' ? changedMeanwhile(seen, subject.now()) : outcome.leaves)
    if (outcome.answer) wentOn(projectId, id, outcome.answer)
    return outcome.answer ? 'done' : outcome.leaves ? 'stopped' : 'failed'
  }, [tell, wentOn])
}

/** Resolves once a press on it waits no more, here or in Specrails. */
const noLongerWaits = (projectId: string, id: AgreedId): Promise<void> => new Promise((resolve) => {
  const waits = (): boolean => { const own = agreementStore.read(projectId, id)?.state; return own === 'kept' || own === 'sending' || own === 'left' }
  if (!waits()) { resolve(); return }
  const stop = agreementStore.subscribe(() => { if (!waits()) { stop(); resolve() } })
})

/**
 * Agrees with what was decided apart from the card, if it still says what they had `seen` there when they went to decide
 * (null: something they were writing by then could not be written). `by`: the card they went from. Only to save it, it
 * is done when it is saved: what they decided goes on from there.
 */
export function useAgreeDecided(): (projectId: string, id: AgreedId, then: AgreedNext, seen: CardSays | null | Promise<CardSays | null>, by: string) => Promise<AgreeResult> {
  const send = useSend(), tell = useTellRefusal()
  return useCallback(async (projectId, id, then, given, by) => {
    const seen = await given
    if (!seen) { agreementStore.set(projectId, id, { state: 'unwritten', at: Date.now() }); return 'stopped' }
    const sent = await send(projectId, id, { press: newPress(), then, seen, by, decided: true })
    if (sent === 'unread') { tell('agree', new Error('')); return 'failed' }
    if ((sent === 'done' || sent === 'waits') && then === 'save') {
      await noLongerWaits(projectId, id)
      return subjectOf(projectId, id).now() ? 'stopped' : 'done'
    }
    return sent === 'done' || sent === 'failed' ? sent : 'stopped'
  }, [send, tell])
}

/** Takes back a press that waits, wherever it is being held. */
export function useTakeBack(): (projectId: string, id: AgreedId) => Promise<void> {
  const tell = useTellRefusal()
  return useCallback(async (projectId, id) => {
    const own = agreementStore.read(projectId, id), subject = subjectOf(projectId, id)
    if (own?.state === 'kept') { settle(projectId, id, null); return }
    try { await agreementStore.inTurn(projectId, id, subject.takeBack) } catch (error) { tell('undo', error); return }
    // It may have gone on just before: then what came of it is told as always.
    if (subject.now() && agreementStore.read(projectId, id) === own) settle(projectId, id, null)
  }, [tell])
}

/** What stands of the person's press on this Intent, or on this plan. */
export function useAgreementOf(projectId: string, id: AgreedId): Agreement | null {
  return useSyncExternalStore(agreementStore.subscribe, () => agreementStore.read(projectId, id))
}

/** Whether something they are changing in it is on its way: from the first key until it is written. */
export const useIsChanging = (projectId: string, id: AgreedId): boolean => useSyncExternalStore(agreementStore.subscribe, () => agreementStore.isChanging(projectId, id))

/** They have begun to change something of what they agreed to: the yes that Specrails holds comes back here, before the change gets there, and goes again with it. */
function bringBack(projectId: string, id: AgreedId): void {
  const own = agreementStore.read(projectId, id), left = own?.state === 'left' ? own : null, subject = subjectOf(projectId, id)
  const then = (left ?? (own ? null : subject.held()))?.then, seen = left?.seen ?? subject.now()?.says
  if (!then || !seen) return
  agreementStore.set(projectId, id, { ...(left ?? { by: '' }), state: 'kept', press: newPress(), then, seen })
  void agreementStore.inTurn(projectId, id, subject.takeBack).catch(() => undefined)
}

/** How long until something that could not be read, or that is about to move, is looked at again. */
const LOOK_AGAIN_MS = 2_000, ONCE_MORE_MS = 1_000

/**
 * Goes on with what was pressed once it can, and follows what Specrails holds. Mount it once for each window: by then the
 * person may be looking at something else, so when it does not go on they are told, with the way back to it.
 */
export function useKeptAgreements(): void {
  const { t } = useTranslation('specPanel')
  const send = useSend(), wentOn = useWentOn()
  const { registerHandler, unregisterHandler, connectionStatus } = useSharedWebSocket()
  const isConnected = useRef(true)
  isConnected.current = connectionStatus === 'connected'
  const stopped = useCallback((projectId: string, id: AgreedId, lapsed?: LapsedYes): void => {
    const about = subjectOf(projectId, id).about(), conversationId = about?.conversationId, why = (lapsed?.why ?? agreementStore.read(projectId, id)?.state) === 'changed' ? 'changed' : 'needsYou'
    if (!about || !conversationId) return
    const subject = about.title || `#${id}`, key = typeof id === 'number' ? `spec:${projectId}:${id}` : `chain:${projectId}:${id}`
    void appAttention.dispatch({
      key: `${key}:not-agreed:${about.updatedAt}`, subjectKey: `question:${key}`, category: 'question', projectId,
      title: t(`card.notice.${why}`), body: subject, copy: { kind: why === 'changed' ? 'review' : 'question', subject },
      // Its conversation may be in front with the card folded: only the card itself says it.
      open: () => requestOpenMission(conversationId), isOnScreen: (focus) => focus.appFocused && agreementStore.isInFront(projectId, id),
    })
  }, [t])

  const look = useRef<(projectId: string, id: AgreedId) => void>(() => undefined), timers = useRef(new Map<string, number>())
  /** While the connection is down there is nothing to look at: it is all looked at when it is back. */
  const lookAgain = useCallback((projectId: string, id: AgreedId, ms: number): void => {
    const key = `${projectId}:${id}`
    window.clearTimeout(timers.current.get(key))
    if (isConnected.current) timers.current.set(key, window.setTimeout(() => { timers.current.delete(key); look.current(projectId, id) }, ms))
  }, [])
  useEffect(() => { const running = timers.current; return () => { for (const timer of running.values()) window.clearTimeout(timer) } }, [])

  /** One that waited here. */
  const goOn = useCallback(async (projectId: string, id: AgreedId, kept: Extract<Agreement, { state: 'kept' }>): Promise<void> => {
    const isStill = (): boolean => agreementStore.read(projectId, id) === kept && !agreementStore.isChanging(projectId, id)
    const { state: _state, ...given } = kept, sent = await send(projectId, id, given, isStill)
    if (sent === 'unread') lookAgain(projectId, id, LOOK_AGAIN_MS)
    if (sent === 'stopped' || sent === 'asks') stopped(projectId, id)
  }, [send, stopped, lookAgain])

  /** Since when one that Specrails held is held no more and nothing has come of it. */
  const moving = useRef(new WeakMap<Agreement, number>())
  /** One that Specrails has: it goes on there, or it does not hold it any more. */
  const follow = useCallback(async (projectId: string, id: AgreedId, left: Extract<Agreement, { state: 'left' }>): Promise<void> => {
    const subject = subjectOf(projectId, id), is = await subject.refresh()
    if (agreementStore.read(projectId, id) !== left) return
    if (is === 'unread') { lookAgain(projectId, id, LOOK_AGAIN_MS); return }
    const held = subject.held(), now = is === 'gone' ? null : subject.now()
    // Another one, given somewhere else, takes its place.
    if (now && held) { if (held.then !== left.then) agreementStore.set(projectId, id, null); return }
    if (!now) {
      const where = is === 'gone' ? {} : subject.went(left.then)
      if (where) { settle(projectId, id, null); wentOn(projectId, id, where) }
      return
    }
    // Specrails says why it did not go ahead: the card tells it from there.
    const lapsed = subject.lapsed()
    if (lapsed) { settle(projectId, id, null); stopped(projectId, id, lapsed); return }
    const next = whatNow(left, now)
    if (next === 'changed' || next === 'marks' || next === 'ask' || now.view.stage === 'failed') {
      settle(projectId, id, next === 'changed' ? changedMeanwhile(left.seen, now) : next === 'marks' ? { state: 'marks', at: Date.now() } : null)
      stopped(projectId, id)
      return
    }
    // It says the same: it is about to be saved, or they have taken it back somewhere else.
    const since = moving.current.get(left) ?? Date.now(), rest = since + ONCE_MORE_MS - Date.now()
    moving.current.set(left, since)
    if (rest > 0) lookAgain(projectId, id, rest); else settle(projectId, id, null)
  }, [lookAgain, stopped, wentOn])

  const consider = useCallback((projectId: string, id: AgreedId): void => {
    if (agreementStore.isChanging(projectId, id)) { bringBack(projectId, id); return }
    const own = agreementStore.read(projectId, id)
    if (own?.state === 'kept') void goOn(projectId, id, own)
    else if (own?.state === 'left') void follow(projectId, id, own)
    // What they changed could not be written: if the yes could not be brought back either, Specrails does not go on without it.
    else if (own?.state === 'unwritten') {
      const subject = subjectOf(projectId, id)
      void subject.refresh().then(async () => { if (subject.held() && agreementStore.read(projectId, id) === own) await agreementStore.inTurn(projectId, id, subject.takeBack) }).catch(() => undefined)
    }
  }, [goOn, follow])
  look.current = consider
  // Whatever frame was missed while the connection was down, it is looked at again when it is back.
  useEffect(() => { if (connectionStatus === 'connected') for (const { projectId, id } of agreementStore.all()) consider(projectId, id) }, [connectionStatus, consider])
  useEffect(() => {
    const stop = agreementStore.subscribe(consider)
    registerHandler('kept-agreements', (raw) => {
      if (!isSpecRecordUpdated(raw) && !isSpecChainUpdated(raw)) return
      // A plan changes with any of its steps.
      for (const { projectId, id } of agreementStore.all()) if (projectId === raw.projectId && (typeof id === 'string' || (isSpecRecordUpdated(raw) && raw.ticketId === id))) consider(projectId, id)
    })
    return () => { stop(); unregisterHandler('kept-agreements') }
  }, [consider, registerHandler, unregisterHandler])
}
