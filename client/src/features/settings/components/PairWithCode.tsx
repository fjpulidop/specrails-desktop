import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'

type Status = 'idle' | 'waiting' | 'connecting' | 'confirm' | 'paired' | 'denied' | 'expired' | 'failed'

export interface PairCodeState {
  status: Status
  code: string | null
  expiresAt: string | null
  device: { name: string; platform: string; check: string } | null
}

const POLL_MS = 1000

function isPairCodeState(value: unknown): value is PairCodeState {
  const state = value as PairCodeState | null
  return !!state && typeof state === 'object' && typeof state.status === 'string'
}

/** `K7M29QXA` → `K7M2 9QXA`, `4821` → `48 21`: read aloud and typed in two halves. */
export function inHalves(digits: string): string {
  const half = Math.ceil(digits.length / 2)
  return `${digits.slice(0, half)} ${digits.slice(half)}`
}

/**
 * Pairing with a short code: Desktop shows the code, the person types it in
 * Companion, and confirms here that the phone asking shows the same number.
 */
export function PairWithCode({ onPaired, onDone }: { onPaired: () => void; onDone: () => void }) {
  const { t } = useTranslation('settings')
  const [state, setState] = useState<PairCodeState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const live = useRef(true)
  const status = state?.status ?? null
  const statusRef = useRef<Status | null>(null)
  statusRef.current = status

  const call = useCallback(async (path: string, method: 'GET' | 'POST'): Promise<PairCodeState | null> => {
    const response = await fetch(`/api/mobile/pair-code${path}`, { method })
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) throw new Error((body as { error?: string } | null)?.error ?? `HTTP ${response.status}`)
    return isPairCodeState(body) ? body : null
  }, [])

  const start = useCallback(async () => {
    setError(null)
    setBusy(true)
    try {
      const next = await call('/start', 'POST')
      if (live.current) setState(next)
    } catch (e) {
      if (live.current) setError((e as Error).message)
    } finally {
      if (live.current) setBusy(false)
    }
  }, [call])

  // A code as soon as the window opens; leaving withdraws it (a phone waiting to be confirmed is declined).
  useEffect(() => {
    live.current = true
    void start()
    return () => {
      live.current = false
      const last = statusRef.current
      if (last === 'waiting' || last === 'connecting' || last === 'confirm') void fetch('/api/mobile/pair-code/cancel', { method: 'POST' }).catch(() => {})
    }
  }, [start])

  // Follow the pairing while it is in course.
  useEffect(() => {
    if (status !== 'waiting' && status !== 'connecting' && status !== 'confirm') return
    const timer = setInterval(() => {
      setNow(Date.now())
      void call('', 'GET').then((next) => { if (live.current && next) setState(next) }).catch(() => { /* next round */ })
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [status, call])

  // The owner's callbacks may be new functions on every render (refreshing the
  // device list re-renders it): read the latest, and run this once per pairing.
  const callbacks = useRef({ onPaired, onDone })
  callbacks.current = { onPaired, onDone }
  useEffect(() => {
    if (status !== 'paired') return
    callbacks.current.onPaired()
    // The device row appears a beat after the welcome: refresh once more, then close.
    const timer = setTimeout(() => { callbacks.current.onPaired(); callbacks.current.onDone() }, 1500)
    return () => clearTimeout(timer)
  }, [status])

  async function decide(approve: boolean): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const next = await call(approve ? '/approve' : '/cancel', 'POST')
      if (live.current && next) setState(next)
    } catch (e) {
      if (live.current) setError((e as Error).message)
    } finally {
      if (live.current) setBusy(false)
    }
  }

  const secondsLeft = state?.expiresAt ? Math.max(0, Math.ceil((Date.parse(state.expiresAt) - now) / 1000)) : null
  const ended = status === 'expired' || status === 'denied' || status === 'failed' || status === 'idle'

  return (
    <div className="flex flex-col items-center gap-3 py-2 text-center" data-testid="pair-with-code">
      {error && <p className="text-sm text-destructive" role="alert">{t('pairCode.startFailed', { error })}</p>}

      {state === null && !error && <div className="h-40 w-full bg-muted/30 rounded-lg motion-safe:animate-pulse" />}

      {status === 'waiting' && state?.code && (
        <>
          <p className="text-sm text-muted-foreground">{t('pairCode.typeIt')}</p>
          <output className="font-mono text-5xl font-semibold tracking-widest tabular-nums select-all" aria-label={t('pairCode.codeLabel', { code: state.code.split('').join(' ') })}>
            {inHalves(state.code)}
          </output>
          {secondsLeft !== null && <p className="text-xs text-muted-foreground" aria-live="off">{t('pairCode.expiresIn', { time: `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}` })}</p>}
        </>
      )}

      {status === 'connecting' && <p className="py-6 text-muted-foreground" role="status">{t('pairCode.connecting')}</p>}

      {status === 'confirm' && state?.device && (
        <div className="flex flex-col items-center gap-3" role="group" aria-label={t('pairCode.confirmTitle', { device: state.device.name })}>
          <p className="text-sm font-medium">{t('pairCode.confirmTitle', { device: state.device.name })}</p>
          <p className="text-sm text-muted-foreground">{t('pairCode.confirmCheck')}</p>
          <output className="font-mono text-4xl font-semibold tracking-widest tabular-nums" aria-label={t('pairCode.checkLabel', { check: state.device.check.split('').join(' ') })}>
            {inHalves(state.device.check)}
          </output>
          <p className="text-xs text-muted-foreground">{t('pairCode.confirmWarning')}</p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void decide(false)}>{t('pairCode.decline')}</Button>
            <Button disabled={busy} onClick={() => void decide(true)}>{t('pairCode.approve')}</Button>
          </div>
        </div>
      )}

      {status === 'paired' && <p className="py-6 text-accent-success font-medium" role="status">{t('pairWeb.paired')}</p>}

      {state !== null && ended && (
        <>
          <p className="py-2 text-sm text-muted-foreground" role="status">
            {status === 'denied' ? t('pairCode.denied') : status === 'failed' ? t('pairCode.failed') : t('pairCode.expired')}
          </p>
          <Button disabled={busy} onClick={() => void start()}>{t('pairCode.newCode')}</Button>
        </>
      )}
      {state === null && error && <Button disabled={busy} onClick={() => void start()}>{t('pairCode.newCode')}</Button>}
    </div>
  )
}
