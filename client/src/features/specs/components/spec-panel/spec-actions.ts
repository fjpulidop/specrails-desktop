import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../../../../lib/notify-error'
import { SpecRefusal } from '../../lib/spec-record-api'

/**
 * Runs the person's actions on a Spec one at a time. `busy` names the one in flight (its
 * button spins, the rest wait). A refusal is told with its reason; a failure of Specrails
 * itself is told as such, never as something the person did wrong.
 */
export function useSpecAction(onDone?: () => void): { busy: string | null; run: <T>(name: string, action: () => Promise<T>) => Promise<T | undefined> } {
  const { t } = useTranslation('specPanel')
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
      if (error instanceof SpecRefusal) {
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
