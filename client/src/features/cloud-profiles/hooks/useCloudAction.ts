import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../../../lib/notify-error'
import { CloudError } from '../lib/cloud-api'
import { ownershipWords } from '../lib/cloud-words'
import type { SyncProblem } from '../lib/types'

/** Refusals whose own words add something to ours. So do the ones that are not of the cloud but of the Spec itself. */
const DETAILED: ReadonlySet<string> = new Set(['bad_request', 'server', 'refused', 'other_repository', 'clone_failed', 'folder', 'numbers_taken', 'unreachable'])

/** Why nothing can be put in a profile, when it is the profile itself: the words of `SyncProblem`. */
const PROFILE_PROBLEMS: ReadonlySet<string> = new Set(['format', 'too_large', 'full', 'no_key', 'local', 'number', 'waiting_key', 'waiting_seal', 'older_cloud'] satisfies Array<SyncProblem['code']>)
/** Behind these two may come a code of the cloud's server ("internal"), which says nothing to a person. */
const codeOnly = ({ code, detail }: CloudError): boolean => (code === 'server' || code === 'refused') && /^[a-z]+(_[a-z]+)*$/.test(detail)

/**
 * Runs what the person asks of the cloud one thing at a time; `busy` names the one under way.
 * A refusal is told in plain words, unless `refused` says it was told in place. Answers
 * undefined when it did not go through.
 */
export function useCloudAction(): { busy: string | null; run: <T>(name: string, action: () => Promise<T>, refused?: (error: CloudError) => boolean) => Promise<T | undefined> } {
  const { t, i18n } = useTranslation('cloudProfiles')
  const [busy, setBusy] = useState<string | null>(null)
  const inFlight = useRef(false)
  const run = useCallback(async <T,>(name: string, action: () => Promise<T>, refused?: (error: CloudError) => boolean): Promise<T | undefined> => {
    if (inFlight.current) return undefined
    inFlight.current = true
    setBusy(name)
    try {
      return await action()
    } catch (failure) {
      const error = failure instanceof CloudError ? failure : new CloudError('unreachable', String(failure))
      if (refused?.(error)) return undefined
      // These say it all; of the rest, some need what the server said.
      const words = ownershipWords(t, error.code, error.details, t('errors.refused')) ?? (error.code === 'refused' && PROFILE_PROBLEMS.has(error.detail) ? t(`problem.${error.detail}`) : null)
      const detail = words === null && (DETAILED.has(error.code) || !i18n.exists(`cloudProfiles:errors.${error.code}`)) && !codeOnly(error) ? error.detail : undefined
      notifyError(words ?? t(`errors.${error.code}`, { defaultValue: t('errors.spec') }), { detail, id: `cloud:${name}`, duration: 10_000 })
      return undefined
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }, [t, i18n])
  return { busy, run }
}
