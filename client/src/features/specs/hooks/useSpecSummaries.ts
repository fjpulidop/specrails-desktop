import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { specSummariesStore, type SpecSummaries } from '../lib/spec-summaries-store'
import type { SpecSummary } from '../lib/spec-record'

export interface SpecRecordUpdatedMessage { type: 'spec_record_updated'; projectId: string; ticketId: number; summary: SpecSummary }
export function isSpecRecordUpdated(raw: unknown): raw is SpecRecordUpdatedMessage {
  const msg = raw as Partial<SpecRecordUpdatedMessage> | null
  return !!msg && msg.type === 'spec_record_updated' && typeof msg.projectId === 'string' && typeof msg.ticketId === 'number' && !!msg.summary
}
/** A Spec changed, or its card went to the trash or came back from it: a list of the Specs under way is read again. */
export function isSpecMoved(raw: unknown): raw is { projectId: string } {
  const msg = raw as { type?: unknown; projectId?: unknown } | null
  return isSpecRecordUpdated(raw) || (!!msg && (msg.type === 'ticket_created' || msg.type === 'ticket_deleted') && typeof msg.projectId === 'string')
}

/** The summaries of a project's Specs, by spec id. Empty until loaded. */
export function useSpecSummaries(projectId: string | null): SpecSummaries {
  useEffect(() => { void specSummariesStore.ensure(projectId) }, [projectId])
  return useSyncExternalStore((listener) => specSummariesStore.subscribe(projectId, listener), () => specSummariesStore.read(projectId))
}

/**
 * Keeps the summaries current: mount it once per window. `onChange` hears every change with
 * the summary it replaced (undefined the first time a Spec is seen), for whoever tells the person.
 */
export function useSpecSummariesSync(onChange?: (message: SpecRecordUpdatedMessage, previous: SpecSummary | undefined) => void): void {
  const { registerHandler, unregisterHandler, connectionStatus } = useSharedWebSocket()
  const changed = useRef(onChange)
  changed.current = onChange
  useEffect(() => {
    registerHandler('spec-summaries', (raw) => {
      if (!isSpecRecordUpdated(raw)) return
      changed.current?.(raw, specSummariesStore.apply(raw.projectId, raw.summary))
    })
    return () => unregisterHandler('spec-summaries')
  }, [registerHandler, unregisterHandler])
  // Frames sent while the connection was down are gone: read again what is held.
  const wasDown = useRef(false)
  useEffect(() => {
    if (connectionStatus !== 'connected') { wasDown.current = true; return }
    if (!wasDown.current) return
    wasDown.current = false
    for (const projectId of specSummariesStore.loadedProjects()) void specSummariesStore.reload(projectId)
  }, [connectionStatus])
}
