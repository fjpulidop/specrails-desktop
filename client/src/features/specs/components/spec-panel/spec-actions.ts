import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../../../../lib/notify-error'
import { openBudgetPanel } from '../../../../lib/app-settings-events'
import { formatUsd } from '../../../../lib/format-usd'
import { openExternalUrl } from '../../../../lib/tauri-shell'
import { ownershipWords } from '../../../cloud-profiles/lib/cloud-words'
import { SpecRefusal, type SpentLimit } from '../../lib/spec-record-api'
import { isBringBackRefusal } from './spec-history-words'

/**
 * Runs the person's actions on a Spec one at a time. `busy` names the one in flight (its
 * button spins, the rest wait). A refusal is told with its reason; a failure of Specrails
 * itself is told as such, never as something the person did wrong.
 */
export function useSpecAction(onDone?: () => void): { busy: string | null; run: <T>(name: string, action: () => Promise<T>) => Promise<T | undefined> } {
  const { t, i18n } = useTranslation('specPanel')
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
      } else if (error instanceof SpecRefusal && error.code === 'not-sufficient' && error.details.length) {
        // The fresh reader's marks are on the card already: say why nothing was saved, in the person's words.
        notifyError(t('errors.readerMarks', { count: error.details.length }), { id: `spec-action:${name}`, duration: 10_000 })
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
      return undefined
    } finally {
      inFlight.current = false
      setBusy(null)
      done.current?.()
    }
  }, [t])
  return { busy, run }
}

/** "Project daily limit ($0.05): $0.10 spent. Raise or clear it, or wait until Sun 00:00." */
function spentLimitWords(t: (key: string, options?: Record<string, unknown>) => string, lang: string, limit: SpentLimit): string {
  const reset = limit.resetsAt ? new Date(limit.resetsAt) : null
  const when = reset && Number.isFinite(reset.getTime()) ? new Intl.DateTimeFormat(lang, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(reset) : null
  const name = t(`errors.limitName.${limit.scope}_${limit.period}`, { amount: formatUsd(limit.limitUsd, lang) })
  return t(when ? 'errors.limitSpentDetail' : 'errors.limitSpentDetailNoReset', { name, spent: formatUsd(limit.spentUsd, lang), when })
}
