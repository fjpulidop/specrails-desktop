// ─── Test in Mobile Device offer (tapflow) ────────────────────────────────────
// A server-authored system row (`mobile-test-offer`) posted after a delivery of a
// project with an iOS or Android app, while Tapflow is installed. Optional, like
// the PR CI offer: it never starts by itself and adds no attention. Start builds
// the app for the simulator and runs it on a Tapflow device (`factory:mobile-test`);
// a multiplatform project asks iOS, Android or both, recommending one. The row is
// updated in place: started → running on <device> | failed (reason).
//
// The same card follows a run the mission's agent started (no delivery: no Start,
// no Retry). Either way the person asked for the run, so once it runs the device
// window opens by itself, once per run and only when it just happened.

import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, AlertOctagon, AlertTriangle, CheckCircle2, FlaskConical, Loader2, ScrollText, SlidersHorizontal, Smartphone } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { API_ORIGIN } from '../../../lib/origin'
import { openDeviceWindow } from '../lib/device-windows'
import { APP_LOGS_EVENT, fetchAppLogSummary, type AppLogsEventDetail } from '../lib/mobile-app-logs'
import { runAppTests } from '../lib/mobile-app-tests'
import { MobileLiveReloadRows } from './MobileLiveReloadRows'
import { MobileSigningHelp } from './MobileSigningHelp'
import { MobileInstallConflictHelp } from './MobileInstallConflictHelp'
import { MobileLockedDeviceHelp } from './MobileLockedDeviceHelp'
import { parseRunInstallConflict, parseRunLockedDevice, parseRunSigning, type RunInstallConflict, type RunLockedDevice, type RunSigning } from '../lib/mobile-signing'

const MobileAppLogsDialog = lazy(() =>
  import('./MobileAppLogsDialog').then((m) => ({ default: m.MobileAppLogsDialog })),
)
const MobileDeviceControlsDialog = lazy(() =>
  import('./MobileDeviceControlsDialog').then((m) => ({ default: m.MobileDeviceControlsDialog })),
)
const MobileAppDebugDialog = lazy(() =>
  import('./MobileAppDebugDialog').then((m) => ({ default: m.MobileAppDebugDialog })),
)
const JobDetailModal = lazy(() =>
  import('../../jobs/components/JobDetailModal').then((m) => ({ default: m.JobDetailModal })),
)

export type MobilePlatform = 'ios' | 'android'
export type MobileTestOfferState = 'offered' | 'started' | 'launched' | 'failed' | 'expired' | 'dismissed'
export interface MobileTestOfferRow {
  kind: 'mobile-test-offer'
  projectId: string
  deliveryId: string
  platforms: MobilePlatform[]
  recommended: MobilePlatform | 'both'
  state: MobileTestOfferState
  runId: string | null
  reason: string | null
  /** Where the app runs; id/sessionId/buildId open the device window (absent on older rows). */
  devices: Array<{ platform: MobilePlatform; name: string; id?: string; sessionId?: string; buildId?: number; logSessionId?: string }>
  /** The person asked for this run: open the device once it runs. */
  autoOpen: boolean
  /** When the server last wrote the row (ISO), to open only a launch that just happened. */
  at: string | null
  /** The mission whose run this is (a run its agent started): its tests run in the same working copy. */
  conversationId: string | null
  /** A failed build's missing signing file: the card offers to set it up or to use a temporary key. */
  signing: RunSigning | null
  /** A failed install's app in the way: the card offers to remove it and run again. */
  installConflict: RunInstallConflict | null
  /** A failed launch's locked device: the card offers to open it and to run again. */
  lockedDevice: RunLockedDevice | null
}

/** A launch older than this (a reload, another device's session) never opens a window by itself. */
const AUTO_OPEN_WINDOW_MS = 3 * 60_000
const openedKey = (runId: string) => `specrails:mobile-test-opened:${runId}`
/** Claims the one automatic open of a run (shared by every window of the app). */
function claimAutoOpen(runId: string): boolean {
  try {
    if (localStorage.getItem(openedKey(runId))) return false
    localStorage.setItem(openedKey(runId), '1')
    return true
  } catch { return false }
}

const STATES: readonly MobileTestOfferState[] = ['offered', 'started', 'launched', 'failed', 'expired', 'dismissed']
const isPlatform = (value: unknown): value is MobilePlatform => value === 'ios' || value === 'android'

/** Parse a system row; null when it is not a mobile test offer. */
export function parseMobileTestOfferRow(content: string): MobileTestOfferRow | null {
  if (!content.startsWith('{')) return null
  let o: Record<string, unknown>
  try { o = JSON.parse(content) as Record<string, unknown> } catch { return null }
  if (!o || o.kind !== 'mobile-test-offer' || typeof o.projectId !== 'string' || typeof o.deliveryId !== 'string' || !STATES.includes(o.state as MobileTestOfferState)) return null
  const platforms = Array.isArray(o.platforms) ? o.platforms.filter(isPlatform) : []
  const devices = Array.isArray(o.devices) ? o.devices.flatMap((d) => {
    const v = d && typeof d === 'object' ? d as Record<string, unknown> : null
    if (!v || !isPlatform(v.platform) || typeof v.name !== 'string') return []
    const openable = typeof v.id === 'string' && typeof v.sessionId === 'string' && typeof v.buildId === 'number'
    return [{ platform: v.platform, name: v.name, ...(openable ? { id: v.id as string, sessionId: v.sessionId as string, buildId: v.buildId as number } : {}), ...(typeof v.logSessionId === 'string' ? { logSessionId: v.logSessionId } : {}) }]
  }) : []
  return {
    kind: 'mobile-test-offer', projectId: o.projectId, deliveryId: o.deliveryId, platforms,
    recommended: isPlatform(o.recommended) || o.recommended === 'both' ? o.recommended as MobilePlatform | 'both' : 'both',
    state: o.state as MobileTestOfferState,
    runId: typeof o.runId === 'string' ? o.runId : null,
    reason: typeof o.reason === 'string' && o.reason.trim() ? o.reason : null,
    devices,
    autoOpen: o.autoOpen === true,
    at: typeof o.at === 'string' ? o.at : null,
    conversationId: typeof o.conversationId === 'string' ? o.conversationId : null,
    signing: parseRunSigning(o.signing),
    installConflict: parseRunInstallConflict(o.installConflict),
    lockedDevice: parseRunLockedDevice(o.lockedDevice),
  }
}

async function post(projectId: string, action: 'start' | 'dismiss', body: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/mobile-test/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const data = await res.json().catch(() => ({})) as { error?: string; ok?: boolean }
    return res.ok && data.ok !== false ? { ok: true } : { ok: false, error: data.error }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

/** The card's log sessions that recorded a crash (read once, then again when the server says one crashed). */
function useCrashedSessions(projectId: string, sessionIds: string[]): Set<string> {
  const [crashed, setCrashed] = useState<Set<string>>(() => new Set())
  const key = sessionIds.join(',')
  useEffect(() => {
    if (!key) return
    let alive = true
    const ids = key.split(',')
    const check = (id: string) => void fetchAppLogSummary(projectId, id).then((summary) => {
      if (alive && summary?.crash) setCrashed((current) => (current.has(id) ? current : new Set(current).add(id)))
    })
    ids.forEach(check)
    const onEvent = (event: Event) => {
      const detail = (event as CustomEvent<AppLogsEventDetail>).detail
      if (detail?.type === 'crash' && detail.projectId === projectId && ids.includes(detail.sessionId)) check(detail.sessionId)
    }
    window.addEventListener(APP_LOGS_EVENT, onEvent)
    return () => { alive = false; window.removeEventListener(APP_LOGS_EVENT, onEvent) }
  }, [projectId, key])
  return crashed
}

export function AgentMobileTestOfferCard({ row }: { row: MobileTestOfferRow }) {
  const { t } = useTranslation('agent')
  const [local, setLocal] = useState<MobileTestOfferState | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [logOpen, setLogOpen] = useState(false)
  const [appLogs, setAppLogs] = useState<string | null>(null)
  const [controlsOpen, setControlsOpen] = useState(false)
  const [debugOpen, setDebugOpen] = useState(false)
  const crashed = useCrashedSessions(row.projectId, row.devices.flatMap((device) => device.logSessionId ? [device.logSessionId] : []))
  const inFlight = useRef(false)
  // The server row wins once it moved past what this click set.
  const state = row.state !== 'offered' ? row.state : (local ?? row.state)
  const fromAgent = !row.deliveryId
  // Launched just now for the person: show them the device without another click.
  useEffect(() => {
    if (state !== 'launched' || !row.autoOpen || !row.runId) return
    const at = row.at ? Date.parse(row.at) : NaN
    if (!Number.isFinite(at) || Date.now() - at > AUTO_OPEN_WINDOW_MS) return
    const device = row.devices.find((candidate) => candidate.id && candidate.sessionId && candidate.buildId)
    if (!device || !claimAutoOpen(row.runId)) return
    void openDeviceWindow({ deviceId: device.id!, sessionId: device.sessionId!, buildId: device.buildId!, platform: device.platform, name: device.name })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [state, row.autoOpen, row.runId, row.at, row.devices])
  const platformName = (platform: MobilePlatform) => t(`mobileTest.platform.${platform}`)
  const choices: Array<{ id: string; platforms: MobilePlatform[] }> = row.platforms.length > 1
    ? [{ id: 'ios', platforms: ['ios'] }, { id: 'android', platforms: ['android'] }, { id: 'both', platforms: ['ios', 'android'] }]
    : [{ id: row.platforms[0] ?? 'ios', platforms: row.platforms.length ? row.platforms : ['ios'] }]

  const start = async (platforms: MobilePlatform[], id: string) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(id); setError(null)
    const outcome = await post(row.projectId, 'start', { deliveryId: row.deliveryId, platforms })
    if (outcome.ok) setLocal('started')
    else { setError(outcome.error ?? t('mobileTest.startFailed')); inFlight.current = false }
    setBusy(null)
  }
  const dismiss = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy('dismiss')
    const outcome = await post(row.projectId, 'dismiss', { deliveryId: row.deliveryId })
    if (outcome.ok) setLocal('dismissed')
    else inFlight.current = false
    setBusy(null)
  }

  if (state === 'dismissed') return <p data-testid="agent-mobile-test-offer" data-state="dismissed" className="text-xs text-muted-foreground">{t('mobileTest.dismissed')}</p>
  const tone = state === 'launched' ? 'success' : state === 'failed' ? 'warning' : 'info'
  const Icon = state === 'launched' ? CheckCircle2 : state === 'failed' ? AlertTriangle : Smartphone
  const devices = row.devices.map((device) => t('mobileTest.onDevice', { platform: platformName(device.platform), device: device.name })).join(', ')
  return (
    <section data-testid="agent-mobile-test-offer" data-state={state} aria-label={t('mobileTest.title')}
      className="rounded-xl border border-border/60 bg-surface/50 px-3.5 py-3 text-xs">
      <div className="flex items-start gap-2">
        <Icon aria-hidden className={cn('mt-0.5 h-4 w-4 shrink-0', tone === 'success' ? 'text-accent-success' : tone === 'warning' ? 'text-accent-warning' : 'text-accent-info')} />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">
            {state === 'offered' ? t('mobileTest.title')
              : state === 'started' ? t('mobileTest.started')
              : state === 'launched' ? t('mobileTest.launched', { devices })
              : state === 'expired' ? t('mobileTest.expired')
              : t('mobileTest.failed')}
          </p>
          <p className="mt-1 whitespace-pre-line leading-4 text-muted-foreground">
            {state === 'offered' ? (row.platforms.length > 1 ? t('mobileTest.bodyChoose') : t('mobileTest.body', { platform: platformName(row.platforms[0] ?? 'ios') }))
              : state === 'started' ? t(fromAgent ? 'mobileTest.startedBodyMission' : 'mobileTest.startedBody')
              : state === 'launched' ? (crashed.size ? t('appLogs.crashedBody') : t('mobileTest.launchedBody'))
              : state === 'expired' ? t('mobileTest.expiredBody')
              : (row.reason ?? t('mobileTest.failedBody')) + (fromAgent ? `\n${t('mobileTest.failedBodyMission')}` : '')}
          </p>
          {error && <p role="alert" className="mt-1.5 flex items-start gap-1.5 leading-4 text-destructive"><AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden />{error}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {(state === 'offered' ? choices : state === 'failed' && !fromAgent ? [choices.find((choice) => choice.id === row.recommended) ?? choices[0]!] : []).map((choice) => {
              const recommended = choice.id === row.recommended || choices.length === 1
              return (
                <button key={choice.id} type="button" data-agent-interactive data-testid={`agent-mobile-test-start-${choice.id}`} disabled={busy !== null}
                  onClick={() => void start(choice.platforms, choice.id)}
                  className={cn('inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-opacity disabled:opacity-60',
                    recommended ? 'bg-accent-primary text-primary-foreground hover:opacity-90' : 'border border-border/60 text-muted-foreground hover:text-foreground')}>
                  {busy === choice.id && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                  {state === 'failed' ? t('mobileTest.retry') : choices.length === 1 ? t('mobileTest.start') : choice.id === 'both' ? t('mobileTest.both') : platformName(choice.id as MobilePlatform)}
                </button>
              )
            })}
            {state === 'offered' && (
              <button type="button" data-agent-interactive data-testid="agent-mobile-test-dismiss" disabled={busy !== null} onClick={() => void dismiss()}
                className="inline-flex min-h-7 items-center rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
                {t('mobileTest.notNow')}
              </button>
            )}
            {state === 'launched' && row.devices.filter((device) => device.id && device.sessionId && device.buildId).map((device) => (
              <button key={device.id} type="button" data-agent-interactive data-testid={`agent-mobile-test-open-device-${device.platform}`} disabled={busy !== null}
                onClick={() => {
                  setBusy(`open-${device.id}`); setError(null)
                  void openDeviceWindow({ deviceId: device.id!, sessionId: device.sessionId!, buildId: device.buildId!, platform: device.platform, name: device.name })
                    .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
                    .finally(() => setBusy(null))
                }}
                className="inline-flex min-h-7 items-center gap-1.5 rounded-md bg-accent-primary px-2.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60">
                {busy === `open-${device.id}` ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Smartphone className="h-3 w-3" aria-hidden />}
                {t('mobileTest.openDevice', { device: device.name })}
              </button>
            ))}
            {state === 'launched' && row.devices.filter((device) => device.logSessionId).map((device) => {
              const didCrash = crashed.has(device.logSessionId!)
              return (
                <button key={`logs-${device.logSessionId}`} type="button" data-agent-interactive data-testid={`agent-mobile-test-app-logs-${device.platform}`} data-crashed={didCrash || undefined}
                  onClick={() => setAppLogs(device.logSessionId!)}
                  className={cn('inline-flex min-h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors',
                    didCrash ? 'border-destructive/40 text-destructive hover:bg-destructive/5' : 'border-border/60 text-muted-foreground hover:text-foreground')}>
                  {didCrash ? <AlertOctagon className="h-3 w-3" aria-hidden /> : <ScrollText className="h-3 w-3" aria-hidden />}
                  {didCrash ? t('appLogs.crashedOn', { device: device.name }) : row.devices.length > 1 ? t('appLogs.openOn', { device: device.name }) : t('appLogs.open')}
                </button>
              )
            })}
            {state === 'launched' && row.runId && (
              <button type="button" data-agent-interactive data-testid="agent-mobile-test-device-controls" onClick={() => setControlsOpen(true)}
                className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
                <SlidersHorizontal className="h-3 w-3" aria-hidden />{t('deviceControls.button')}
              </button>
            )}
            {state === 'launched' && row.runId && (
              <button type="button" data-agent-interactive data-testid="agent-mobile-test-debug" onClick={() => setDebugOpen(true)}
                className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
                <Activity className="h-3 w-3" aria-hidden />{t('appDebug.button')}
              </button>
            )}
            {state === 'launched' && row.conversationId && (
              <button type="button" data-agent-interactive data-testid="agent-mobile-test-run-tests" disabled={busy !== null}
                onClick={() => {
                  setBusy('tests'); setError(null)
                  void runAppTests(row.projectId, { conversationId: row.conversationId, platforms: row.platforms })
                    .then((outcome) => { if (!outcome.ok) setError(outcome.error || t('appTests.runFailed')) })
                    .finally(() => setBusy(null))
                }}
                className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
                {busy === 'tests' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <FlaskConical className="h-3 w-3" aria-hidden />}
                {t('appTests.run')}
              </button>
            )}
            {row.runId && state !== 'offered' && (
              <button type="button" data-agent-interactive data-testid="agent-mobile-test-open-log" onClick={() => setLogOpen(true)}
                className="inline-flex min-h-7 items-center rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
                {t('mobileTest.openLog')}
              </button>
            )}
          </div>
          {state === 'failed' && row.runId && row.signing && <MobileSigningHelp projectId={row.projectId} runId={row.runId} signing={row.signing} />}
          {state === 'failed' && row.runId && row.installConflict && <MobileInstallConflictHelp projectId={row.projectId} runId={row.runId} conflict={row.installConflict} />}
          {state === 'failed' && row.runId && row.lockedDevice && (
            <MobileLockedDeviceHelp projectId={row.projectId} runId={row.runId} device={row.lockedDevice}
              onOpen={(device) => void openDeviceWindow({ deviceId: device.id, sessionId: device.sessionId, buildId: device.buildId, platform: device.platform, name: device.name })} />
          )}
          {state === 'launched' && row.runId && <MobileLiveReloadRows projectId={row.projectId} runId={row.runId} />}
        </div>
      </div>
      {appLogs && (
        <Suspense fallback={null}>
          <MobileAppLogsDialog projectId={row.projectId} sessionId={appLogs} onClose={() => setAppLogs(null)} />
        </Suspense>
      )}
      {debugOpen && row.runId && (
        <Suspense fallback={null}>
          <MobileAppDebugDialog projectId={row.projectId} runId={row.runId} platforms={row.devices.map((device) => device.platform)} onClose={() => setDebugOpen(false)} />
        </Suspense>
      )}
      {controlsOpen && row.runId && (
        <Suspense fallback={null}>
          <MobileDeviceControlsDialog projectId={row.projectId} runId={row.runId} onClose={() => setControlsOpen(false)} />
        </Suspense>
      )}
      {logOpen && row.runId && (
        <Suspense fallback={null}>
          <JobDetailModal jobId={row.runId} projectId={row.projectId} onClose={() => setLogOpen(false)} />
        </Suspense>
      )}
    </section>
  )
}
