// What the page does when something is pressed: asks the server, says what happened and offers to undo it when it can be undone.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { openProjectSettings } from '../../../lib/app-settings-events'
import { useDesktop } from '../../../hooks/useDesktop'
import { useOpenSpec } from '../../../hooks/useOpenSpec'
import { requestOpenMission } from '../../../lib/mission-events'
import { notifyError } from '../../../lib/notify-error'
import { useSignIn } from '../../cloud-profiles/hooks/useSignIn'
import { useCommandConsent } from '../../specs/components/spec-panel/CommandsElsewhere'
import { specApi } from '../../specs/lib/spec-record-api'
import type { SpecStanding } from '../../specs/lib/spec-record'
import { SpecLaunchDialog } from '../../specs/components/spec-panel/SpecLaunchDialog'
import { startInConversation } from '../../specs/components/spec-panel/spec-conversation'
import { useTerminals } from '../../terminals/context/TerminalsContext'
import { ScheduleDialog, type Purpose } from '../components/ScheduleDialog'
import { SETTINGS, type Acts } from '../lib/acts'
import { againOf, endOfNow } from '../lib/plan'
import { refusalKey, scheduleApi, type Done, type Refusal } from '../lib/schedule-api'
import { scheduleStore } from '../lib/schedule-store'
import type { Words } from '../lib/said'
import { doneWords, limitWords } from '../lib/told'
import { allLeft, countOf, leftOf, needsPerson, type GroupView, type ItemView, type ScheduleView, type SpecView } from '../lib/view'
import { phrase, when } from '../lib/when'
import { sentences } from '../lib/words'

type Asked = { kind: 'launch' | 'removeAll'; group: GroupView; items: ItemView[] }
const ids = (items: ItemView[]): string[] => items.map(({ id }) => id)
/** Looks again at what they lack. One that cannot be looked at says nothing: what was known stays. */
export const lookAgain = (items: ItemView[]): Promise<void> => scheduleApi.look(ids(items)).then(() => undefined, () => undefined).finally(() => scheduleStore.refresh())

export function useScheduleActs(view: ScheduleView | null, words: Words): { acts: Acts; dialogs: ReactNode; openDialog: (purpose?: Purpose) => void; /** When the person did something here last: its toast already says what changed. */ actedAt: RefObject<number> } {
  const { s, clock } = words, openSpec = useOpenSpec(), terminals = useTerminals(), { activeProjectId } = useDesktop(), { signIn: signInToCloud } = useSignIn()
  const [purpose, setPurpose] = useState<Purpose | null>(null), [asked, setAsked] = useState<Asked | null>(null), [isBusy, setBusy] = useState(false)
  /** The launch dialog of a Spec: to launch it again, or only to give it more margin. */
  const [again, setAgain] = useState<{ projectId: string; standing: SpecStanding; purpose: 'relaunch' | 'rules'; itemId?: string } | null>(null), [reading, setReading] = useState<{ item: ItemView; projectId: string; target: { spec: number } | { chain: string }; turn: number } | null>(null)

  const actedAt = useRef(0)
  /** `done`: what is said when it is done; with how many, it is the server who counts them. */
  const ask = useCallback(async (does: () => Promise<unknown>, done: string | ((count: number) => string), options: { undo?: () => Promise<unknown>; failed?: 'error.change' | 'error.launch'; /** What is said of it when it could not be done, if there is something better than the usual. */ refused?: (error: Refusal) => string | null } = {}): Promise<boolean> => {
    try {
      actedAt.current = Date.now()
      const answer = await does() as Partial<Done> | undefined, stays = answer?.not?.filter(({ why }) => why === 'needsYou').length ?? 0
      toast.success(typeof done === 'string' ? done : done(countOf(answer?.goes ?? [])), {
        ...(stays && { description: s('launchNow.notReady', { count: stays }) }),
        ...(options.undo && { action: { label: s('toast.undo'), onClick: () => { void options.undo!().then(() => scheduleStore.refresh(), () => notifyError(s('error.change'))) } } }),
      })
      return true
    } catch (error) { notifyError(options.refused?.(error as Refusal) ?? s(refusalKey(error, options.failed ?? 'error.change'))); return false } finally { void scheduleStore.refresh() }
  }, [s])

  const acts = useMemo<Acts>(() => {
    const open = (item: ItemView, spec: SpecView): void => openSpec({ projectId: item.project.id, specId: spec.id, conversationId: spec.mission })
    const signIn = (projectId: string, agent: string | undefined, command: string): void => { void terminals.createAndType(activeProjectId ?? projectId, command, { name: agent }) }
    const rules = (item: ItemView, spec: SpecView, purpose: 'relaunch' | 'rules'): void => { void specApi.standing(item.project.id, spec.id).then((standing) => setAgain({ projectId: item.project.id, standing, purpose, itemId: item.id }), () => notifyError(s('loadFailed'))) }
    return {
      openMission: requestOpenMission,
      openSpec: open,
      signIn,
      look: lookAgain,
      retry: (item, spec) => scheduleApi.retry(item.project.id, spec.id).then(() => true, (error: Error) => { if (error.message !== 'invalid-state') notifyError(s('error.launch')); return false }).finally(() => scheduleStore.refresh()),
      fix: (item, lack, group) => {
        const spec = item.specs.find(({ standing }) => standing === 'stopped') ?? item.specs[0]!
        switch (lack.code) {
          case 'signin': if (lack.command) signIn(item.project.id, lack.detail, lack.command); else void lookAgain([item]); return
          case 'cloud': signInToCloud(); return
          case 'agent': setPurpose({ kind: 'agent', group, items: [item] }); return
          case 'commands': setReading((before) => ({ item, projectId: item.project.id, target: item.what, turn: (before?.turn ?? 0) + 1 })); return
          case 'own_limit': rules(item, spec, 'rules'); return
          case 'question': if (spec.mission) requestOpenMission(spec.mission); else open(item, spec); return
          case 'repository': case 'no_repository': case 'base_branch': openProjectSettings(...SETTINGS[lack.code], item.project.id); return
          default: void lookAgain([item])
        }
      },
      resume: (item, spec) => void startInConversation(item.project.id, { id: spec.id, title: spec.title, conversationId: spec.mission ?? undefined }, 'live', spec.mission).then(requestOpenMission, () => notifyError(s('error.launch'))),
      relaunch: (item, spec) => rules(item, spec, 'relaunch'),
      goOnNow: (item) => void ask(() => scheduleApi.launch([item.id]), s('toast.goesOn', { count: 1 }), { failed: 'error.launch' }),
      goOn: (group) => void ask(() => scheduleApi.goOn(group.id), s('toast.goesOn', { count: 2 }), { failed: 'error.launch' }),
      launchNow: (items, group) => setAsked({ kind: 'launch', group, items }),
      move: (items, group) => setPurpose({ kind: 'move', group, items }),
      again: (item) => setPurpose({ kind: 'new', chosen: [{ projectId: item.project.id, what: item.what }] }),
      tonight: (items, group) => { const { startsAt, to } = againOf(scheduleStore.get().view, group, clock.now); void ask(() => scheduleApi.move(ids(items), to), (count) => doneWords(count, startsAt, { s, clock })) },
      reorder: (group, item, by) => {
        const items = [...group.items], from = items.findIndex(({ id }) => id === item.id)
        items.splice(Math.max(0, Math.min(items.length - 1, from + by)), 0, ...items.splice(from, 1))
        scheduleStore.show((shown) => ({ ...shown, groups: shown.groups.map((one) => (one.id === group.id ? { ...one, items } : one)) }))
        void scheduleApi.change(group.id, { order: ids(items) }).catch((error: unknown) => notifyError(s(refusalKey(error, 'error.change')))).finally(() => scheduleStore.refresh())
      },
      remove: (item) => void ask(() => scheduleApi.remove([item.id]), s('toast.removed', { count: leftOf(item) }), { undo: () => scheduleApi.restore([item.id]) }),
      removeAll: (group) => setAsked({ kind: 'removeAll', group, items: group.items.filter(({ state }) => state === 'waiting') }),
      change: (group) => setPurpose({ kind: 'change', group }),
      add: (group) => setPurpose({ kind: 'add', group }),
      raise: (group) => setPurpose({ kind: 'raise', group }),
      keepAwake: () => void ask(() => scheduleApi.keepAwake(), s('toast.saved')),
    }
  }, [openSpec, terminals, activeProjectId, clock, s, ask, signInToCloud])

  const count = allLeft(asked?.items ?? []), start = asked ? Date.parse(asked.group.startsAt) : 0
  const goes = asked?.items.filter((item) => !needsPerson(item)) ?? [], going = allLeft(goes), unready = count - going
  const confirm = async (): Promise<void> => {
    if (!asked) return
    setBusy(true)
    // What was left behind is looked at when it is launched: only then is it known that something is still missing.
    const refused = ({ code, about }: Refusal): string | null => (code === 'not-ready' && about?.every(({ why }) => why === 'needsYou') ? s('launchNow.notReady', { count }) : null)
    const isDone = asked.kind === 'launch' ? await ask(() => scheduleApi.launch(ids(asked.items)), (count) => s('toast.launched', { count }), { failed: 'error.launch', refused })
      : await ask(() => scheduleApi.remove(ids(asked.items)), s('toast.removed', { count }), { undo: () => scheduleApi.restore(ids(asked.items)) })
    setBusy(false)
    if (isDone) setAsked(null)
  }
  const isPast = start <= clock.now, most = view?.places.most ?? 2, launchWords = (group: GroupView): string => sentences([
    s(isPast ? 'launchNow.bodyLate' : 'launchNow.body', { count: going, atOnce: s('dialog.told.atOnce', { count: Math.min(most, goes.length) }), until: phrase(clock, 'until', start) }),
    ...limitWords({ count: going, startsAt: clock.now, endsAt: endOfNow(group, clock.now), spendUsd: group.spendUsd, keepFree: group.keepFree }, words), unready > 0 && s('launchNow.notReady', { count: unready }),
  ], words.language)
  const dialogs = <>
    <ScheduleDialog purpose={purpose} onClose={() => setPurpose(null)} />
    <ConfirmDialog open={!!asked} onOpenChange={(open) => { if (!open && !isBusy) setAsked(null) }} busy={isBusy} tone={asked?.kind === 'removeAll' ? 'destructive' : 'default'} onConfirm={confirm} testId="schedule-confirm-dialog"
      title={asked?.kind === 'removeAll' ? s('removeAll.title', { count, when: when(clock, start, 'for') }) : s('launchNow.title', { count: going })}
      description={!asked ? '' : asked.kind === 'removeAll' ? s(asked.group.counts.working ? 'removeAll.bodyRunning' : 'removeAll.body') : launchWords(asked.group)}
      confirmLabel={asked?.kind === 'removeAll' ? s('removeAll.confirm') : s('launchNow.confirm')} confirmDisabled={asked?.kind === 'launch' && going === 0} />
    {again && <SpecLaunchDialog open onOpenChange={(open) => { if (!open) { const { itemId, purpose: why } = again; setAgain(null); if (why === 'rules' && itemId) void scheduleApi.look([itemId]).finally(() => scheduleStore.refresh()) } }} projectId={again.projectId} standing={again.standing} conversationId={again.standing.record.conversationId} purpose={again.purpose} onStarted={() => { setAgain(null); void scheduleStore.refresh() }} />}
    {reading && <ReadCommands key={reading.turn} projectId={reading.projectId} target={reading.target} onAccepted={() => { const { item } = reading; setReading(null); void lookAgain([item]) }} />}
  </>
  return { acts, dialogs, actedAt, openDialog: useCallback((next?: Purpose) => setPurpose(next ?? { kind: 'new' }), []) }
}

/** The commands somebody wrote elsewhere, to be read and accepted: the app's own dialog, opened from the row of the Spec that lacks them. */
function ReadCommands({ projectId, target, onAccepted }: { projectId: string; target: { spec: number } | { chain: string }; onAccepted: () => void }) {
  const { review, dialog } = useCommandConsent(projectId, target, onAccepted), opened = useRef(false)
  useEffect(() => { if (!opened.current) { opened.current = true; void review() } })
  return dialog
}
