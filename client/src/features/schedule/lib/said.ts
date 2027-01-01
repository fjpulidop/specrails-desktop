// What a row says: its state in the app's one vocabulary, and the sentence of why. Pure: codes and figures in, words out.

import { GitMerge, type LucideIcon } from 'lucide-react'
import type { TFunction } from 'i18next'
import type { RunState } from '../../../components/ui/run-state/run-state'
import { railRunState } from '../../specs/lib/spec-record'
import { standingLabel } from '../../specs/components/spec-panel/spec-words'
import { needsPerson, type GroupView, type ItemView, type SpecView } from './view'
import { lasted, sentence, tagFor, type Clock } from './when'
import { withOne } from './words'

export { firstLack, goneWords, holdWords, lackWords, missedWords, startsWords } from '../../../../../server/modules/schedule/words/said'

/** `s`: of this page. `p`: of the Spec panel, whose names it uses for every state. `inbox`: «Abrir misión», «Abrir Spec». */
export interface Words { s: TFunction<'schedule'>; p: TFunction<'specPanel'>; inbox: TFunction<'inbox'>; clock: Clock; language: string }
/** `lined`: with its hairline. Before the hour only what is not ready has it, so that a list of forty ready ones stays quiet. */
export interface Said { state: RunState; label: string; lined: boolean; icon?: LucideIcon; quiet?: boolean }

export function specSaid(spec: SpecView, { s, p }: Words): Said {
  if (spec.standing === 'saved') return { state: 'queued', label: spec.waitsFor ? p('chain.waitsFor', { id: spec.waitsFor }) : s('state.waiting'), lined: false }
  if (spec.standing === 'live') return { state: 'working', label: p('mode.live'), lined: false }
  if (spec.standing === 'merged') return { state: 'done', label: s('state.merged'), lined: false, icon: GitMerge }
  if (spec.standing === 'gone') return { state: 'stopped', label: s('state.gone'), lined: false }
  return { state: railRunState(spec.standing), label: standingLabel(p, spec.standing), lined: false, quiet: spec.standing === 'watching-ci' }
}

const CHAIN_STATE = { ready: 'queued', working: 'working', checks: 'working', stopped: 'blocked', held: 'paused', done: 'review' } as const
/** `isFull`: every place of the computer is taken. Only then, and with nothing else in the way, it waits for a place. */
export function itemSaid(item: ItemView, group: Pick<GroupView, 'moment' | 'hold'> | null, words: Words, isFull = false): Said {
  const { s, p } = words, lined = group?.moment !== 'ahead'
  if (item.state === 'waiting') {
    if (needsPerson(item)) return { state: 'needs-input', label: s('state.needsYou'), lined: true }
    if (!item.lookedAt) return { state: 'queued', label: s('state.checking'), lined }
    if (item.lacks.length) return { state: 'queued', label: s('state.waiting'), lined }
    return { state: 'queued', label: !lined ? s('state.ready') : isFull && (!group?.hold || group.hold.code === 'slow') ? p('standing.queued') : s('state.waiting'), lined }
  }
  if (item.state === 'launching') return { state: 'queued', label: s('state.starting'), lined }
  if (item.state === 'missed') return { state: 'stopped', label: s('state.missed'), lined }
  // With checks that do not finish, or on hold since the hour limit: for the person, unless it was given another hour.
  if (item.waits) return { state: 'needs-input', label: s('state.waitsForYou'), lined: true }
  if (item.heldAt) return { state: 'queued', label: s('state.waiting'), lined: true }
  // While the Spec it is at is on hold, a chain does not work either: it says the same.
  const held = item.chain && item.specs.find(({ standing }) => standing.startsWith('paused'))
  if (held) return { ...specSaid(held, words), lined }
  if (item.chain) return { state: CHAIN_STATE[item.chain.standing], label: p(`chain.standing.${item.chain.standing}`), lined, quiet: item.chain.standing === 'checks' }
  return { ...specSaid(item.specs[0]!, words), lined }
}

/** The words of this feature for whoever is not a component of it: the inbox and its notices. */
export function plainWords(t: TFunction<never>, language: string, now = Date.now()): Words {
  const of = (namespace: string) => ((key: string, options?: Record<string, unknown>) => String((t as unknown as (key: string, options?: Record<string, unknown>) => unknown)(`${namespace}:${key}`, options))) as never
  const s = withOne(of('schedule'))
  return { s, p: of('specPanel'), inbox: of('inbox'), language, clock: { s, language, tag: tagFor(language), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, now } }
}

export { lasted, sentence }
