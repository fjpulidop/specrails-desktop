// Where an Intent's pre-hand-off checks and living spec stand, kept live: read on mount,
// followed over the socket (`flow.spec`), and polled while something runs (the socket may be down).
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { flowApi, type IntentSpecStatus } from './intent-api'

const POLL_MS = 5000

export function useIntentSpec(projectId: string, flowId: string, surface: string): {
  status: IntentSpecStatus | null
  busy: boolean
  check: () => void
  tellAgent: () => Promise<{ sent: boolean; reason?: string } | null>
} {
  const [status, setStatus] = useState<IntentSpecStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const version = useRef(0)
  const read = useCallback(() => {
    const mine = ++version.current
    void flowApi.spec(projectId, flowId).then((value) => { if (version.current === mine) setStatus(value) }, () => undefined)
  }, [projectId, flowId])
  useEffect(() => { setStatus(null); read() }, [read])
  const socket = useContext(SharedWebSocketContext)
  useEffect(() => {
    if (!socket) return
    const id = `flow-spec:${surface}:${flowId}`
    socket.registerHandler(id, (raw: unknown) => {
      const message = raw as { type?: string; projectId?: string; flowId?: string; spec?: IntentSpecStatus } | null
      if (message?.type !== 'flow.spec' || message.projectId !== projectId || message.flowId !== flowId || !message.spec) return
      version.current += 1
      setStatus(message.spec)
    })
    return () => socket.unregisterHandler(id)
  }, [socket, projectId, flowId, surface])
  const running = status?.state === 'syncing' || status?.checking === true
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(read, POLL_MS)
    return () => window.clearInterval(timer)
  }, [running, read])
  const check = useCallback(() => {
    setBusy(true)
    const mine = ++version.current
    void flowApi.preHandOff(projectId, flowId)
      .then((value) => { if (version.current === mine) setStatus(value) }, () => undefined)
      .finally(() => setBusy(false))
  }, [projectId, flowId])
  const tellAgent = useCallback(async () => {
    setBusy(true)
    try { return await flowApi.tellAgent(projectId, flowId) } catch { return null } finally { setBusy(false) }
  }, [projectId, flowId])
  return { status, busy, check, tellAgent }
}
