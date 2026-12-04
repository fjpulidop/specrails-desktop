import { useEffect, useRef, useState } from 'react'
import { getApiBase } from '../../../lib/api'

export interface DeliveryRecoveryTarget {
  repositoryId: string
  expectedDeliveryCommit: string
  expectedBaseCommit: string
}

interface RecoveryStatus {
  target: DeliveryRecoveryTarget | null
  conflictFiles?: string[]
  baseCommit?: string
  attempt: {
    attemptId: string
    phase: 'resolving' | 'verifying' | 'verified' | 'manual_intervention_required' | 'failed'
    candidateCommit: string | null
    verificationRunId: string | null
    unresolvedPaths: string[]
    failureReason: string | null
  } | null
}

function active(attempt: RecoveryStatus['attempt'] | undefined) {
  return attempt?.phase === 'resolving' || attempt?.phase === 'verifying'
}

export function useDeliveryRecovery(projectId: string | null, deliveryId: string | null, onSettled: () => void) {
  const endpoint = projectId && deliveryId
    ? `${getApiBase(projectId)}/pr-deliveries/${encodeURIComponent(deliveryId)}/conflict-recovery`
    : null
  const activeEndpoint = useRef(endpoint)
  activeEndpoint.current = endpoint
  const [view, setView] = useState<{ endpoint: string; status: RecoveryStatus } | null>(null)
  const [error, setError] = useState<{ endpoint: string; detail: string } | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const submitting = useRef<string | null>(null)
  const knownActive = useRef<{ endpoint: string; attemptId: string } | null>(null)
  const status = view?.endpoint === endpoint ? view?.status : null

  useEffect(() => {
    if (!endpoint) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      let interval = 6000
      try {
        const response = await fetch(endpoint, { signal: controller.signal })
        if (!response.ok) return
        const next = await response.json() as RecoveryStatus
        if (controller.signal.aborted) return
        setView({ endpoint, status: next })
        if (next.attempt && active(next.attempt)) {
          knownActive.current = { endpoint, attemptId: next.attempt.attemptId }
          interval = 1200
        } else if (next.attempt && knownActive.current?.endpoint === endpoint && knownActive.current.attemptId === next.attempt.attemptId) {
          knownActive.current = null
          onSettled()
        }
      } catch {
        // Keep the last durable status during a transient connection failure.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void poll(), interval)
      }
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [endpoint, onSettled, revision])

  const start = async (target: DeliveryRecoveryTarget) => {
    if (!endpoint || submitting.current === endpoint) return
    submitting.current = endpoint
    setPending(endpoint)
    setError(null)
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(target) })
      const data = await response.json() as { attemptId?: string; detail?: string }
      if (!response.ok || !data.attemptId) throw new Error(data.detail ?? '')
      if (activeEndpoint.current !== endpoint) return
      knownActive.current = { endpoint, attemptId: data.attemptId }
      setView({ endpoint, status: { target: null, attempt: {
        attemptId: data.attemptId, phase: 'resolving', candidateCommit: null,
        verificationRunId: null, unresolvedPaths: [], failureReason: null,
      } } })
    } catch (reason) {
      if (activeEndpoint.current === endpoint) setError({ endpoint, detail: reason instanceof Error ? reason.message : '' })
    } finally {
      if (submitting.current === endpoint) {
        submitting.current = null
        setPending(null)
        setRevision((value) => value + 1)
      }
    }
  }

  return { status, error: error?.endpoint === endpoint ? error.detail : null, busy: !!endpoint && (pending === endpoint || active(status?.attempt)), start }
}
