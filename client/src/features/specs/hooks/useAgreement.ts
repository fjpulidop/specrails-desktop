import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { appAttention } from '../../../lib/attention/app-attention'
import { requestOpenMission } from '../../../lib/mission-events'
import { notifyError } from '../../../lib/notify-error'
import { useMissionWindows } from '../../missions/context/MissionWindowsContext'
import { useTellRefusal } from '../components/spec-panel/spec-actions'
import { agreementStore, changedMeanwhile, whatNow, type Agreeable, type AgreedId, type Agreement } from '../lib/agreement-store'
import { cardSays, marksSomethingNew, planSays, saysTheSame, type CardSays } from '../lib/intent-card'
import { movedSpecs } from '../lib/moved-specs'
import { notStartedWords } from '../lib/refusal-words'
import { specChainsStore } from '../lib/spec-chains-store'
import type { AgreedNext, NotStartedWhy } from '../lib/spec-record'
import { SpecRefusal, specApi, type AgreeAnswer, type AgreeInput } from '../lib/spec-record-api'
import { specStandingStore } from '../lib/spec-standing-store'
import { isSpecChainUpdated } from './useSpecChains'
import { isSpecRecordUpdated } from './useSpecSummaries'

/** `stopped`: nothing was done, and the card says why. `failed`: nothing was done, and the person was told. */
export type AgreeResult = 'done' | 'stopped' | 'failed'
/** `seen`: what the card said when they pressed. */
export type Agree = (projectId: string, id: AgreedId, input: AgreeInput, seen: CardSays) => Promise<AgreeResult>

/** What one yes agrees to, as this window knows it. */
interface Subject {
  refresh: () => Promise<unknown>
  now: () => Agreeable | null
  about: () => { title: string; conversationId?: string; updatedAt: string } | null
  agree: (input: AgreeInput) => Promise<Pick<Partial<AgreeAnswer>, 'record'> & { notStarted?: NotStartedWhy }>
}
function intentOf(projectId: string, id: number): Subject {
  const standing = () => specStandingStore.read(projectId, id).standing
  return {
    refresh: () => specStandingStore.refresh(projectId, id),
    now: () => { const now = standing(), view = now?.summary.intent; return now?.record.state === 'intent' && view ? { view, says: cardSays(now.record) } : null },
    about: () => standing()?.record ?? null,
    agree: (input) => specApi.agree(projectId, id, input),
  }
}
function planOf(projectId: string, id: string): Subject {
  const chain = () => specChainsStore.read(projectId).find((each) => each.id === id)
  const steps = () => (chain()?.members ?? []).filter(({ state }) => state === 'intent').map((member) => specStandingStore.read(projectId, member.id).standing?.record)
  return {
    refresh: async () => {
      await specChainsStore.reload(projectId)
      await Promise.all((chain()?.members ?? []).map((member) => specStandingStore.refresh(projectId, member.id)))
    },
    now: () => { const now = chain(), records = steps(); return now?.intent && records.length ? { view: now.intent, says: planSays(now.members.map((member) => member.id), cardSays(...records.flatMap((record) => record ?? []))) } : null },
    about: () => { const now = chain(); return now ? { title: now.name, conversationId: now.conversationId, updatedAt: now.updatedAt } : null },
    // A plan is never built live: with them, each of its Specs would be waiting for the one before.
    agree: ({ then, seen, decided }) => specApi.agreeChain(projectId, id, { then: then === 'save' ? 'save' : 'alone', seen, ...(decided ? { decided } : {}) }),
  }
}
const subjectOf = (projectId: string, id: AgreedId): Subject => typeof id === 'number' ? intentOf(projectId, id) : planOf(projectId, id)

/** What a refusal leaves standing on the card, or null when it is one to tell like any other. */
function inTheWay(error: SpecRefusal, { then }: AgreeInput, seen: CardSays): Agreement | null {
  switch (error.code) {
    case 'changed-since': return { state: 'changed', at: Date.now() }
    case 'not-sufficient': return { state: 'marks', at: Date.now() }
    case 'auto-checking': return { state: 'kept', then, seen }
    case 'to-decide': return error.needs ? { state: 'decide', then, seen, needs: error.needs } : null
    default: return null
  }
}

/** Agrees to an Intent or a plan: one at a time for each, wherever it was pressed, and as many at once as there are. */
export function useAgreement(): Agree {
  const { t } = useTranslation('specPanel')
  const tell = useTellRefusal()
  return useCallback<Agree>(async (projectId, id, input, seen) => {
    if (agreementStore.read(projectId, id)?.state === 'sending') return 'stopped'
    agreementStore.set(projectId, id, { state: 'sending', then: input.then })
    const subject = subjectOf(projectId, id)
    // The mission of an Intent goes on showing it wherever it is built, from the moment it leaves. A plan stays in its own.
    const mission = typeof id === 'number' ? subject.about()?.conversationId : undefined
    if (mission) movedSpecs.set(projectId, mission, id as number)
    let left: Agreement | null = null
    let answer: Awaited<ReturnType<Subject['agree']>> | undefined
    try { answer = await subject.agree(input) }
    catch (error) {
      left = error instanceof SpecRefusal ? inTheWay(error, input, seen) : null
      if (!left) tell('agree', error)
    }
    if (mission && (answer?.record?.conversationId ?? mission) === mission) movedSpecs.set(projectId, mission, null)
    // What it says now is on the screen before the gesture can be pressed again.
    await subject.refresh()
    agreementStore.set(projectId, id, left?.state === 'changed' ? changedMeanwhile(seen, subject.now()) : left)
    if (typeof id === 'number') { if (answer) agreementStore.tellDone(projectId, id, answer as AgreeAnswer) }
    // An Intent keeps it in its record, and says it on its panel.
    else if (answer?.notStarted) notifyError(t('card.notStarted', { reason: notStartedWords(t, answer.notStarted) }), { id: `spec-agree:${id}`, duration: 15_000 })
    return answer ? 'done' : left ? 'stopped' : 'failed'
  }, [t, tell])
}

/** Agrees with what was decided apart from the card, if it still says what they had `seen` there when they went to decide. */
export function useAgreeDecided(): (projectId: string, id: AgreedId, then: AgreedNext, seen: CardSays) => Promise<AgreeResult> {
  const agree = useAgreement()
  return useCallback(async (projectId, id, then, seen) => {
    const now = subjectOf(projectId, id).now(), isSame = !!now && saysTheSame(now.says, seen)
    // What is marked while it is being read is still being settled: whoever saves it looks at what is left.
    if (isSame && (now.view.stage === 'checking' || !marksSomethingNew(now.says, seen))) return agree(projectId, id, { then, seen: now.view.version, decided: true }, seen)
    agreementStore.set(projectId, id, isSame ? { state: 'marks', at: Date.now() } : changedMeanwhile(seen, now))
    return 'stopped'
  }, [agree])
}

/** What stands of the person's press on this Intent, or on this plan. */
export function useAgreementOf(projectId: string, id: AgreedId): Agreement | null {
  return useSyncExternalStore(agreementStore.subscribe, () => agreementStore.read(projectId, id))
}

/** Leaves with Specrails a press that this window keeps. If it cannot take it, it goes on from here for as long as the window is open. */
async function leaveWithHost(projectId: string, id: AgreedId, kept: Extract<Agreement, { state: 'kept' }>): Promise<void> {
  const subject = subjectOf(projectId, id), now = subject.now()
  if (!now || !saysTheSame(now.says, kept.seen)) return
  const answer = await subject.agree({ then: kept.then, seen: now.view.version }).catch(() => null)
  if (answer && agreementStore.read(projectId, id) === kept) agreementStore.set(projectId, id, null)
}

/**
 * Sends what was pressed once it can be. Mount it once for each window: by then the person may be looking at something
 * else, so when it cannot be sent they are told, with the way back to it.
 */
export function useKeptAgreements(): void {
  const { t } = useTranslation('specPanel')
  const agree = useAgreement()
  const { registerHandler, unregisterHandler, connectionStatus } = useSharedWebSocket()
  const windows = useMissionWindows()
  const stopped = useCallback((projectId: string, id: AgreedId, why: 'changed' | 'needsYou'): void => {
    const about = subjectOf(projectId, id).about(), conversationId = about?.conversationId
    if (!about || !conversationId) return
    const subject = about.title || `#${id}`, key = typeof id === 'number' ? `spec:${projectId}:${id}` : `chain:${projectId}:${id}`
    void appAttention.dispatch({
      key: `${key}:not-agreed:${about.updatedAt}`, subjectKey: `question:${key}`, category: 'question', projectId,
      title: t(`card.notice.${why}`), body: subject, copy: { kind: why === 'changed' ? 'review' : 'question', subject },
      // Its conversation may be in front with the card folded: only the card itself says it.
      open: () => requestOpenMission(conversationId), isOnScreen: (focus) => focus.appFocused && agreementStore.isInFront(projectId, id),
    })
  }, [t])
  const consider = useCallback(async (projectId: string, id: AgreedId): Promise<void> => {
    const kept = (): Extract<Agreement, { state: 'kept' }> | null => {
      const agreement = agreementStore.read(projectId, id)
      return agreement?.state === 'kept' && !agreementStore.isChanging(projectId, id) ? agreement : null
    }
    if (!kept()) return
    const subject = subjectOf(projectId, id)
    await subject.refresh()
    const agreement = kept(), now = subject.now()
    if (!agreement) return
    const next = whatNow(agreement, now)
    if (next === 'wait') return
    if (next !== 'send') {
      agreementStore.set(projectId, id, next === 'changed' ? changedMeanwhile(agreement.seen, now) : next === 'marks' ? { state: 'marks', at: Date.now() } : null)
      if (next !== 'drop') stopped(projectId, id, next === 'changed' ? 'changed' : 'needsYou')
      return
    }
    if (await agree(projectId, id, { then: agreement.then, seen: now!.view.version }, agreement.seen) !== 'stopped') return
    const left = agreementStore.read(projectId, id)?.state
    if (left === 'changed') stopped(projectId, id, 'changed')
    else if (left === 'marks' || left === 'decide') stopped(projectId, id, 'needsYou')
  }, [agree, stopped])
  // Its mission goes to another window, and this one may be closing: the press is not lost with it, and the other one shows it.
  useEffect(() => {
    for (const { projectId, id, agreement } of agreementStore.all()) {
      const mission = subjectOf(projectId, id).about()?.conversationId
      if (agreement.state === 'kept' && mission && !windows.isEditable(mission)) void leaveWithHost(projectId, id, agreement)
    }
  }, [windows])
  // Whatever frame was missed while the connection was down, it is looked at again when it is back.
  useEffect(() => { if (connectionStatus === 'connected') for (const { projectId, id } of agreementStore.all()) void consider(projectId, id) }, [connectionStatus, consider])
  useEffect(() => {
    const stop = agreementStore.subscribe((projectId, id) => void consider(projectId, id))
    registerHandler('kept-agreements', (raw) => {
      if (!isSpecRecordUpdated(raw) && !isSpecChainUpdated(raw)) return
      // A plan changes with any of its steps.
      for (const { projectId, id } of agreementStore.all()) if (projectId === raw.projectId && (typeof id === 'string' || (isSpecRecordUpdated(raw) && raw.ticketId === id))) void consider(projectId, id)
    })
    return () => { stop(); unregisterHandler('kept-agreements') }
  }, [consider, registerHandler, unregisterHandler])
}
