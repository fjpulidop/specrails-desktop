import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { notifyError } from '../../../../lib/notify-error'
import { openBudgetPanel } from '../../../../lib/app-settings-events'
import { formatUsd } from '../../../../lib/format-usd'
import { openExternalUrl } from '../../../../lib/tauri-shell'
import { awayWords, refusalWords } from '../../lib/refusal-words'
import type { SpecChain, SpecRecord } from '../../lib/spec-record'
import { SpecRefusal, type AgreeNeeds, type SpentLimit, type TakenBack } from '../../lib/spec-record-api'
import { openConversation } from './spec-conversation'
import { isBringBackRefusal } from './spec-history-words'

/**
 * Tells the person why `name` was not done: a refusal, with its reason; a failure of Specrails itself, as such and
 * never as something they did wrong.
 */
export function useTellRefusal(): (name: string, error: unknown) => void {
  const { t, i18n } = useTranslation('specPanel')
  return useCallback((name: string, error: unknown): void => {
    const known = error instanceof SpecRefusal ? awayWords(t, error.away) ?? refusalWords(t, error.code, error.details, error.detail) : null
    if (error instanceof SpecRefusal && error.code === 'daily_budget_exceeded') {
      // A spent limit: which one, in the person's words, and the way to raise it (or wait).
      const limit = error.limit
      notifyError(t('errors.limitSpent'), {
        detail: limit ? spentLimitWords(t, i18n.language, limit) : [error.detail, error.action].filter(Boolean).join(' '),
        // Limits of both scopes are changed in one place: Analytics ▸ Spend limits.
        action: { label: t('errors.openLimit'), onClick: openBudgetPanel },
        id: `spec-action:${name}`, duration: 15_000,
      })
    } else if (error instanceof SpecRefusal && isBringBackRefusal(error.code)) {
      notifyError(t('errors.refused'), { detail: t(`history.refused.${error.code}`), id: `spec-action:${name}`, duration: 12_000 })
    } else if (error instanceof SpecRefusal && known !== null) {
      // What stands in the way, and how to get past it. In a project shared with the person's other computers it may be a pull request.
      const pullRequest = error.details[1]
      notifyError(t('errors.refused'), {
        detail: known,
        ...(pullRequest?.startsWith('https://') ? { action: { label: t('errors.openPullRequest'), onClick: () => void openExternalUrl(pullRequest) } } : {}),
        id: `spec-action:${name}`, duration: 15_000,
      })
    } else if (error instanceof SpecRefusal) {
      // A failure of Specrails stays long enough to be read: its detail says what to put right.
      notifyError(error.specrailsFailed ? t('errors.specrailsFailed') : t('errors.refused'), { detail: [error.detail, ...error.details].filter(Boolean).join(' '), id: `spec-action:${name}`, duration: error.specrailsFailed ? 20_000 : 10_000 })
    } else {
      // Specrails did not answer. What the browser says of that is in its own words, and in English.
      console.error(`[specs] ${name}:`, error)
      notifyError(t('errors.refused'), { detail: t('errors.away'), id: `spec-action:${name}` })
    }
  }, [t, i18n])
}

/**
 * Tells what no dialog of ours settles before `specs` can start: a spending limit that is used up (it is raised, or
 * waited for), or not saying where they are built. False when it is something else.
 */
export function useTellNeeds(): (needs: AgreeNeeds, specs: readonly number[]) => boolean {
  const { t } = useTranslation('specPanel')
  return useCallback((needs, specs) => {
    const id = `spec-agree:${specs.join()}`
    if (needs.limit) notifyError(t('errors.limitSpent'), { action: { label: t('errors.openLimit'), onClick: openBudgetPanel }, id, duration: 15_000 })
    else if (needs.repositories) notifyError(t('errors.refused'), { detail: t('errors.noRepository', { count: specs.length, specs: specs.map((spec) => `#${spec}`).join(', ') }), id, duration: 12_000 })
    else return false
    return true
  }, [t])
}

/**
 * Runs the person's actions on a Spec one at a time. `busy` names the one in flight (its
 * button spins, the rest wait), until what it did is in front: `onDone` may be the reading of it.
 */
export function useSpecAction(onDone?: () => void | Promise<void>): { busy: string | null; run: <T>(name: string, action: () => Promise<T>) => Promise<T | undefined> } {
  const tell = useTellRefusal()
  const [busy, setBusy] = useState<string | null>(null)
  const inFlight = useRef(false)
  const done = useRef(onDone)
  done.current = onDone
  const run = useCallback(async <T,>(name: string, action: () => Promise<T>): Promise<T | undefined> => {
    if (inFlight.current) return undefined
    inFlight.current = true
    setBusy(name)
    const rest = (): void => { inFlight.current = false; setBusy(null) }
    try {
      return await action()
    } catch (error) {
      tell(name, error)
      return undefined
    } finally {
      const shown = done.current?.()
      if (shown) void shown.then(rest, rest)
      else rest()
    }
  }, [tell])
  return { busy, run }
}

/**
 * Takes back what they have just agreed to, with the `run` of whoever shows it. Once something of it is built, it says what
 * they can do instead; and where it is now, when something had been written that nobody can tell from work.
 *
 * `shownIn`: the conversation they take it back from. One that only its building had opened is put away with it, so they
 * are taken to the mission where the Intent is again.
 */
export function useUndo(run: ReturnType<typeof useSpecAction>['run'], shownIn: string | null = null): (undo: () => Promise<TakenBack & { record?: Pick<SpecRecord, 'conversationId'>; chain?: Pick<SpecChain, 'conversationId'> }>) => void {
  const { t } = useTranslation('specPanel')
  return useCallback((undo) => {
    void run('undo', async () => {
      try {
        const { keptIn, record, chain } = await undo(), mission = (chain ?? record)?.conversationId
        if (shownIn && mission && mission !== shownIn) openConversation(mission)
        if (keptIn?.length) toast.info(t('card.undoKept'), { description: t('card.undoKeptIn', { places: keptIn.join(', ') }), id: 'spec-action:undo-kept', duration: 30_000 })
      }
      catch (error) {
        if (!(error instanceof SpecRefusal) || error.code !== 'being-built') throw error
        notifyError(t('errors.refused'), { detail: t('card.undoLate'), id: 'spec-action:undo', duration: 10_000 })
      }
    })
  }, [run, t, shownIn])
}

/** "Project daily limit ($0.05): $0.10 spent. Raise or clear it, or wait until Sun 00:00." */
function spentLimitWords(t: (key: string, options?: Record<string, unknown>) => string, lang: string, limit: SpentLimit): string {
  const reset = limit.resetsAt ? new Date(limit.resetsAt) : null
  const when = reset && Number.isFinite(reset.getTime()) ? new Intl.DateTimeFormat(lang, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(reset) : null
  const name = t(`errors.limitName.${limit.scope}_${limit.period}`, { amount: formatUsd(limit.limitUsd, lang) })
  return t(when ? 'errors.limitSpentDetail' : 'errors.limitSpentDetailNoReset', { name, spent: formatUsd(limit.spentUsd, lang), when })
}
