// ─── The living spec on the hand-off card ─────────────────────────────────────
// One quiet line that says where the Intent's OpenSpec change stands right when
// the person decides to hand off: how many requirements a tagged test claims,
// what the spec still misses, and a way to bring it up to date first. It renders
// nothing for an Intent whose spec Specrails does not keep (the scribe helper is
// off) and that never synced, so by default the card is exactly as before.
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { flowApi, specStatusLines, type IntentSpecStatus } from '../lib/intent-api'

const POLL_MS = 5000

export function IntentSpecLine({ projectId, flowId }: { projectId: string; flowId: string }) {
  const { t } = useTranslation('agent')
  const [status, setStatus] = useState<IntentSpecStatus | null>(null)
  const [asking, setAsking] = useState(false)
  const version = useRef(0)
  const read = useCallback(() => {
    const mine = ++version.current
    void flowApi.spec(projectId, flowId).then((value) => { if (version.current === mine) setStatus(value) }, () => undefined)
  }, [projectId, flowId])
  useEffect(() => { setStatus(null); read() }, [read])
  // A sync Specrails starts or settles by itself (a turn ended) reaches the card as it happens.
  const socket = useContext(SharedWebSocketContext)
  useEffect(() => {
    if (!socket) return
    const id = `flow-spec:${flowId}`
    socket.registerHandler(id, (raw: unknown) => {
      const message = raw as { type?: string; projectId?: string; flowId?: string; spec?: IntentSpecStatus } | null
      if (message?.type !== 'flow.spec' || message.projectId !== projectId || message.flowId !== flowId || !message.spec) return
      version.current += 1
      setStatus(message.spec)
    })
    return () => socket.unregisterHandler(id)
  }, [socket, projectId, flowId])
  // A sync in flight settles by itself: follow it until it does (the socket may be down).
  useEffect(() => {
    if (status?.state !== 'syncing') return
    const timer = window.setInterval(read, POLL_MS)
    return () => window.clearInterval(timer)
  }, [status?.state, read])

  const sync = useCallback(() => {
    setAsking(true)
    const mine = ++version.current
    void flowApi.syncSpec(projectId, flowId)
      .then((value) => { if (version.current === mine) setStatus(value) }, () => undefined)
      .finally(() => setAsking(false))
  }, [projectId, flowId])

  const lines = specStatusLines(status)
  if (!lines.headline) return null
  return (
    <div data-testid="flow-hand-off-spec" className="space-y-0.5 text-label leading-4 text-muted-foreground">
      <p className="tabular-nums">
        <span data-testid="flow-hand-off-spec-headline">{t(`flow.spec.${lines.headline.key}`, lines.headline.values ?? {})}</span>
        {lines.canSync && (
          <>
            {' · '}
            <button type="button" data-testid="flow-hand-off-spec-sync" className="underline underline-offset-2 hover:text-foreground disabled:opacity-60" onClick={sync} disabled={asking}>
              {t('flow.spec.syncNow')}
            </button>
          </>
        )}
      </p>
      {lines.misses.length > 0 && (
        <p data-testid="flow-hand-off-spec-misses" className="tabular-nums text-accent-warning">
          {t('flow.spec.misses')}{' '}
          {lines.misses.map((miss) => t(`flow.spec.${miss.key}`, { count: miss.count })).join(' · ')}
        </p>
      )}
    </div>
  )
}
