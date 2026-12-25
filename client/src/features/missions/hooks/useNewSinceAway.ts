import { useEffect, useRef, useState } from 'react'
import type { AgentMessage } from '../lib/agent-api'
import { isFromThePerson } from '../components/AgentAutomaticTurn'

interface Row extends Pick<AgentMessage, 'context_refs'> { id: string; role: string; content: string; conversation_id?: string }

/** The last message the person saw in each mission (while the window was in front and the mission open). */
const lastSeen = new Map<string, string>()
/** Where each mission's "New" line sits: above this message, until the person writes there. */
const markers = new Map<string, string>()

const committed = (row: Row) => !row.id.startsWith('local-') && !row.id.startsWith('err-')

/** The window is in front: visible and focused. */
function present(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()
}

function latestId(rows: readonly Row[]): string | null {
  for (let i = rows.length - 1; i >= 0; i--) if (committed(rows[i])) return rows[i].id
  return null
}

/**
 * The first row the person has not seen: the agent's reply or an app card that
 * arrived after `seen`. The person's own messages never start the new part.
 */
export function firstNewRow<T extends Row>(rows: readonly T[], seen: string, shows: (row: T) => boolean): string | null {
  const index = rows.findIndex((row) => row.id === seen)
  if (index < 0) return null
  for (let i = index + 1; i < rows.length; i++) {
    const row = rows[i]
    if (row.role === 'user' || !committed(row)) continue
    if (shows(row)) return row.id
  }
  return null
}

/**
 * Where the agent started writing while the person was away (the app in the
 * background, or another mission open): the message the "New" line sits above.
 * The line stays put while they read, and moves only when they come back to
 * something newer; writing in the mission clears it.
 */
export function useNewSinceAway<T extends Row>(conversationId: string | null | undefined, rows: readonly T[], shows: (row: T) => boolean): string | null {
  const [marker, setMarker] = useState<string | null>(() => (conversationId ? markers.get(conversationId) ?? null : null))
  const latest = useRef(rows)
  latest.current = rows
  const showsRef = useRef(shows)
  showsRef.current = shows
  /** Came back before the mission's messages loaded: settle once the last look is among them. */
  const pending = useRef(false)

  useEffect(() => {
    if (!conversationId) { setMarker(null); return }
    const place = (id: string | null) => {
      if (id) markers.set(conversationId, id)
      setMarker(markers.get(conversationId) ?? null)
    }
    // Coming back to the mission (or to the app): mark what arrived since the last look.
    const arrive = () => {
      if (!present()) return
      const seen = lastSeen.get(conversationId)
      if (seen && !latest.current.some((row) => row.conversation_id === conversationId)) { pending.current = true; return }
      pending.current = false
      if (seen) place(firstNewRow(latest.current, seen, showsRef.current))
      const now = latestId(latest.current)
      if (now) lastSeen.set(conversationId, now)
    }
    arrive()
    setMarker(markers.get(conversationId) ?? null)
    const onVisibility = () => { if (document.visibilityState === 'visible') arrive() }
    window.addEventListener('focus', arrive)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', arrive)
      document.removeEventListener('visibilitychange', onVisibility)
      // Leaving the mission while looking at it: everything on screen was seen.
      if (present()) {
        const now = latestId(latest.current)
        if (now) lastSeen.set(conversationId, now)
      }
    }
  }, [conversationId])

  // While the person is here, what arrives is seen as it comes; their own message clears the line.
  useEffect(() => {
    if (!conversationId) return
    const marked = markers.get(conversationId)
    if (marked) {
      const at = rows.findIndex((row) => row.id === marked)
      if (at >= 0 && rows.slice(at + 1).some(isFromThePerson)) {
        markers.delete(conversationId)
        setMarker(null)
      }
    }
    if (!present()) return
    const seen = lastSeen.get(conversationId)
    if (pending.current) {
      // Wait for this mission's own messages; a last look no longer among them marks nothing.
      if (seen && !rows.some((row) => row.conversation_id === conversationId)) return
      pending.current = false
      const id = seen ? firstNewRow(rows, seen, showsRef.current) : null
      if (id) { markers.set(conversationId, id); setMarker(id) }
    }
    const now = latestId(rows)
    if (now) lastSeen.set(conversationId, now)
  }, [conversationId, rows])

  return marker
}

/** Tests: forget every mission's last look and line. */
export function __resetNewSinceAway(): void {
  lastSeen.clear()
  markers.clear()
}
