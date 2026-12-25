import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../../../../lib/notify-error'
import { openBudgetPanel } from '../../../../lib/app-settings-events'
import { formatUsd } from '../../../../lib/format-usd'
import { openExternalUrl } from '../../../../lib/tauri-shell'
import { ownershipWords } from '../../../cloud-profiles/lib/cloud-words'
import { SpecRefusal, type AgreeNeeds, type SpentLimit } from '../../lib/spec-record-api'
import { isBringBackRefusal } from './spec-history-words'

/**
 * Tells the person why `name` was not done: a refusal, with its reason; a failure of Specrails itself, as such and
 * never as something they did wrong.
 */
export function useTellRefusal(): (name: string, error: unknown) => void {
  const { t, i18n } = useTranslation('specPanel')
  return useCallback((name: string, error: unknown): void => {
    const shared = error instanceof SpecRefusal ? ownershipWords(t, error.code, error.details, error.detail) : null
    if (error instanceof SpecRefusal && error.code === 'daily_budget_exceeded') {
      // A spent limit: which one, in the person's words, and the way to raise it (or wait).
      const limit = error.limit
      notifyError(t('errors.limitSpent'), {
        detail: limit ? spentLimitWords(t, i18n.language, limit) : [error.detail, error.action].filter(Boolean).join(' '),
        // Limits of both scopes are changed in one place: Analytics ▸ Spend limits.
        action: { label: t('errors.openLimit'), onClick: openBudgetPanel },
        id: `spec-action:${name}`, duration: 15_000,
      })
    } else if (error instanceof SpecRefusal && error.code === 'no-repository') {
      // A Spec that does not say where it is built: which ones, in the person's words; they choose on the Spec.
      const specs = error.details.map((id) => `#${id}`).join(', ')
      notifyError(t('errors.refused'), { detail: specs ? t('errors.noRepository', { count: error.details.length, specs }) : t('errors.noGitRepository'), id: `spec-action:${name}`, duration: 12_000 })
    } else if (error instanceof SpecRefusal && isBringBackRefusal(error.code)) {
      notifyError(t('errors.refused'), { detail: t(`history.refused.${error.code}`), id: `spec-action:${name}`, duration: 12_000 })
    } else if (error instanceof SpecRefusal && shared !== null) {
      // The project is in a profile, shared with the person's other computers: what stands in the way, and how to get past it.
      const pullRequest = error.details[1]
      notifyError(t('errors.refused'), {
        detail: shared,
        ...(pullRequest?.startsWith('https://') ? { action: { label: t('errors.openPullRequest'), onClick: () => void openExternalUrl(pullRequest) } } : {}),
        id: `spec-action:${name}`, duration: 15_000,
      })
    } else if (error instanceof SpecRefusal) {
      // A failure of Specrails stays long enough to be read: its detail says what to put right.
      notifyError(error.specrailsFailed ? t('errors.specrailsFailed') : t('errors.refused'), { detail: [error.detail, ...error.details].filter(Boolean).join(' '), id: `spec-action:${name}`, duration: error.specrailsFailed ? 20_000 : 10_000 })
    } else {
      notifyError(t('errors.unreachable'), { detail: error instanceof Error ? error.message : String(error), id: `spec-action:${name}` })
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
 * button spins, the rest wait).
 */
export function useSpecAction(onDone?: () => void): { busy: string | null; run: <T>(name: string, action: () => Promise<T>) => Promise<T | undefined> } {
  const tell = useTellRefusal()
  const [busy, setBusy] = useState<string | null>(null)
  const inFlight = useRef(false)
  const done = useRef(onDone)
  done.current = onDone
  const run = useCallback(async <T,>(name: string, action: () => Promise<T>): Promise<T | undefined> => {
    if (inFlight.current) return undefined
    inFlight.current = true
    setBusy(name)
    try {
      return await action()
    } catch (error) {
      tell(name, error)
      return undefined
    } finally {
      inFlight.current = false
      setBusy(null)
      done.current?.()
    }
  }, [tell])
  return { busy, run }
}

/** Takes back what they have just agreed to, with the `run` of whoever shows it. Once something of it is built, it says what they can do instead. */
export function useUndo(run: ReturnType<typeof useSpecAction>['run']): (undo: () => Promise<unknown>) => void {
  const { t } = useTranslation('specPanel')
  return useCallback((undo) => {
    void run('undo', async () => {
      try { await undo() }
      catch (error) {
        if (!(error instanceof SpecRefusal) || error.code !== 'being-built') throw error
        notifyError(t('errors.refused'), { detail: t('card.undoLate'), id: 'spec-action:undo', duration: 10_000 })
      }
    })
  }, [run, t])
}

/** "Project daily limit ($0.05): $0.10 spent. Raise or clear it, or wait until Sun 00:00." */
function spentLimitWords(t: (key: string, options?: Record<string, unknown>) => string, lang: string, limit: SpentLimit): string {
  const reset = limit.resetsAt ? new Date(limit.resetsAt) : null
  const when = reset && Number.isFinite(reset.getTime()) ? new Intl.DateTimeFormat(lang, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(reset) : null
  const name = t(`errors.limitName.${limit.scope}_${limit.period}`, { amount: formatUsd(limit.limitUsd, lang) })
  return t(when ? 'errors.limitSpentDetail' : 'errors.limitSpentDetailNoReset', { name, spent: formatUsd(limit.spentUsd, lang), when })
}
