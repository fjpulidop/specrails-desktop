// ─── How an inbox item reads, everywhere ─────────────────────────────────────
// One wording per item: the inbox row and the notification (OS notification,
// toast) read the item through this function, so the same item never says two
// different things in two places. Pure: the caller passes its translate
// function (a hook binds it in React, the attention pipeline binds the app's i18n).

import type { TFunction } from 'i18next'
import { formatUsd } from '../../../lib/format-usd'
import { reasonWords } from '../../cloud-profiles/lib/cloud-words'
import { heldWords, notStartedWords, stopReason } from '../../specs/lib/refusal-words'
import i18n from '../../../lib/i18n'
import { amountOf } from '../../schedule/lib/money'
import { lackWords, missedWords, plainWords } from '../../schedule/lib/said'
import { phrase } from '../../schedule/lib/when'
import type { InboxItem, InboxSchedule } from './inbox-model'

export interface InboxItemText {
  /** The item's title (a reached limit is worded here, in the app's language; an engine is called as the app calls it). */
  title: string
  /** The kind's words ("Spec stopped", "Waiting for your word"…). */
  kindLabel: string
  /** Why, or what to do: the server's plain-language detail, the limit's figures, the chain's progress, the computer that left, how to sign in. */
  detail: string | null
}

type Translate = TFunction | ((key: string, options?: Record<string, unknown>) => string)

/** What a delivery needs, among the engines. */
export const GIT = 'git'

function kindLabelOf(item: InboxItem, t: Translate): string {
  switch (item.kind) {
    case 'delivery': return String(t(item.delivery?.waits === 'findings' ? 'inbox:kinds.deliveryFindings' : 'inbox:kinds.deliveryWord'))
    case 'intent': return String(item.intent?.lapsed ? t('inbox:kinds.intentLapsed') : item.intent?.asks ? t('inbox:kinds.intentAsks', { count: item.intent.asks }) : t(item.action === 'open-chain' ? 'inbox:kinds.planWord' : 'inbox:kinds.intentWord'))
    case 'chain': return String(t(item.chain?.standing === 'held' ? 'inbox:kinds.chainHeld' : 'inbox:kinds.chainStopped'))
    case 'limit': return String(t('inbox:kinds.capReached'))
    case 'mission': return String(t('inbox:missionCard.networkWait'))
    case 'engine': return String(t(item.engine?.of === GIT ? 'inbox:kinds.engineGit' : item.engine?.why === 'signin' ? 'inbox:kinds.engineSignin' : 'inbox:kinds.engineFails'))
    case 'missing': return String(t('schedule:inbox.missing'))
    case 'left': {
      const { why = 'over', count = 1 } = item.schedule ?? {}
      return String(why !== 'over' ? t('inbox:kinds.capReached') : count > 1 ? t('schedule:inbox.leftGroup', { count }) : t('schedule:inbox.left'))
    }
    default: return String(t(`inbox:kinds.${item.kind}`))
  }
}

/** Why a yes that waited did not go ahead. Of a question that came up, the question itself. */
function lapsedDetail({ detail, intent }: InboxItem, t: Translate): string | null {
  const { why, ...said } = intent!.lapsed!
  const is = why !== 'refused' ? why : said.code === 'to-decide' ? 'decide' : said.code === 'being-built' ? 'building' : why
  return is === 'asks' ? detail : is === 'refused' ? notStartedWords(t as TFunction<never>, said) : String(t(`inbox:lapsed.${is}`))
}

/** What is missing, or why it did not start, as the page of what is scheduled says it. */
function scheduleDetail(schedule: InboxSchedule, t: Translate): string {
  const words = plainWords(t as TFunction<never>, i18n.language), { why, lack, reason, count, halfway = 0, usd = 0 } = schedule
  if (why === 'missing') return [lackWords(lack!, false, words, schedule.endsAt), count > 1 ? String(t('inbox:waitsForThis', { count })) : ''].filter(Boolean).join(' · ')
  if (why !== 'over') return words.s(`group.${why}`, { amount: amountOf(usd, words.language) })
  return halfway === count ? String(t('inbox:scheduleHeld')) : reason ? missedWords(reason, schedule, words) : words.s('left.time', { by: phrase(words.clock, 'by', Date.parse(schedule.endsAt)) })
}

export const inboxItemTitle = (item: InboxItem, t: Translate): string => item.untitled ? String(t('agent:untitled')) : item.title

export function inboxItemText(item: InboxItem, t: Translate): InboxItemText {
  const kindLabel = kindLabelOf(item, t), title = inboxItemTitle(item, t)
  const limit = item.limit
  if (limit) {
    return {
      title: String(t(`inbox:cap.title.${limit.scope}.${limit.period}`)),
      kindLabel,
      detail: String(t('inbox:cap.detail', { spent: formatUsd(limit.spentUsd), budget: formatUsd(limit.limitUsd) })),
    }
  }
  if (item.kind === 'abandoned' && item.computer) return { title, kindLabel, detail: String(t('inbox:abandoned', { computer: item.computer })) }
  if (item.intent?.lapsed) return { title, kindLabel, detail: lapsedDetail(item, t) }
  // As its card in the mission says it: the wait is over, and it goes on when they say.
  if (item.kind === 'mission') return { title, kindLabel, detail: String(t('agent:networkWait.body.manual')) }
  if (item.schedule) return { title, kindLabel, detail: scheduleDetail(item.schedule, t) }
  if (item.start) return { title, kindLabel, detail: notStartedWords(t as TFunction<never>, item.start) }
  if (item.stop) return { title, kindLabel, detail: stopReason(t as TFunction<never>, item.stop) }
  if (item.engine) {
    // What a provider answers when its session is over is never how to sign in again. Git's own words are, when nothing can be typed.
    const { of, why, command } = item.engine, isTold = why === 'engine' || (of === GIT && !command)
    return { title, kindLabel, detail: isTold ? item.detail : String(command ? t('inbox:engine.signIn', { command }) : t('inbox:engine.signInTo', { engine: item.title })) }
  }
  const chain = item.chain
  if (chain?.heldStart) return { title, kindLabel, detail: heldWords(t as TFunction<never>, chain) }
  const progress = chain && chain.total > 0 ? String(t('inbox:chain.specs', { done: Math.min(chain.done, chain.total), total: chain.total })) : null
  if (item.kind === 'finished') return { title, kindLabel, detail: [progress, String(t('inbox:chain.unmerged'))].filter(Boolean).join(' · ') }
  return { title, kindLabel, detail: item.detail ? reasonWords(t as TFunction<never>, item.detail) : progress }
}
