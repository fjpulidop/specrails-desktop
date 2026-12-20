import { useCallback, useEffect, useRef, useState } from 'react'
import { getSpecPorts, type SpecPortsSnapshot } from '../lib/spec-ports-api'

/** A port scan costs a couple of system calls: refresh slower than the resources table, and only while open. */
const SPEC_PORTS_POLL_MS = 5000

/** Listening ports of the Specs' checkouts, read only while the Resources popover is open. */
export function useSpecPorts(open: boolean) {
  const [snapshot, setSnapshot] = useState<SpecPortsSnapshot | null>(null)
  const controller = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    try {
      const next = await getSpecPorts(current.signal)
      if (!current.signal.aborted) setSnapshot(next)
    } catch {
      // Ports are a secondary view: a failed read keeps the last snapshot.
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, SPEC_PORTS_POLL_MS)
    return () => { window.clearInterval(timer); controller.current?.abort() }
  }, [open, refresh])

  return { snapshot, refresh }
}
