// ─── Device controls of a launched run (OpenSpec change `add-mobile-device-controls`) ───
// What a developer does to a simulator/emulator while testing: where it is, a deep link, a push, a permission,
// light or dark, Face ID / fingerprint, and (Android) no network. What the platform cannot do is shown with why.

import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Fingerprint, Link2, Loader2, MapPin, Moon, ShieldCheck, SlidersHorizontal, WifiOff } from 'lucide-react'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { Input } from '../../../components/ui/input'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { cn } from '../../../lib/utils'
import { fetchDeviceControls, runDeviceControl, type DeviceControlsDevice, type PermissionService } from '../lib/mobile-device-controls'

const PLACES = [
  { id: 'madrid', latitude: 40.4168, longitude: -3.7038 },
  { id: 'london', latitude: 51.5074, longitude: -0.1278 },
  { id: 'newYork', latitude: 40.7128, longitude: -74.006 },
  { id: 'sanFrancisco', latitude: 37.7749, longitude: -122.4194 },
  { id: 'tokyo', latitude: 35.6762, longitude: 139.6503 },
] as const

function Section({ icon, title, unsupported, children }: { icon: ReactNode; title: string; unsupported?: string | null; children: ReactNode }) {
  return (
    <section className="space-y-2 border-b border-border/50 py-3 first:pt-0 last:border-b-0">
      <h3 className="flex items-center gap-2 text-xs font-medium text-foreground">{icon}{title}</h3>
      {unsupported ? <p className="text-xs leading-4 text-muted-foreground">{unsupported}</p> : children}
    </section>
  )
}

function Action({ id, busy, disabled, onClick, children, testId }: { id: string; busy: string | null; disabled?: boolean; onClick(): void; children: ReactNode; testId?: string }) {
  return (
    <button type="button" data-testid={testId} disabled={busy !== null || disabled} onClick={onClick}
      className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
      {busy === id && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}{children}
    </button>
  )
}

export function MobileDeviceControlsDialog({ projectId, runId, onClose }: { projectId: string; runId: string; onClose(): void }) {
  const { t } = useTranslation('agent')
  const [devices, setDevices] = useState<DeviceControlsDevice[] | null>(null)
  const [platform, setPlatform] = useState<'ios' | 'android' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [latitude, setLatitude] = useState('')
  const [longitude, setLongitude] = useState('')
  const [url, setUrl] = useState('')
  const [pushTitle, setPushTitle] = useState('')
  const [pushBody, setPushBody] = useState('')
  const [service, setService] = useState<PermissionService>('location')

  useEffect(() => {
    let alive = true
    void fetchDeviceControls(projectId, runId).then((list) => {
      if (!alive) return
      setDevices(list)
      setPlatform((current) => current ?? list[0]?.platform ?? null)
      if (list[0]?.permissions.length) setService(list[0].permissions[0]!)
    })
    return () => { alive = false }
  }, [projectId, runId])

  const device = devices?.find((candidate) => candidate.platform === platform) ?? null
  const reason = (action: string) => {
    const text = device?.actions[action]
    if (!text) return null
    const code = device?.codes?.[action]
    return code ? t(`deviceControls.unsupported.${code}`, { defaultValue: text }) : text
  }
  /** What was done, in the person's language (the server's summary is for agents and the app log). */
  const done = (body: Record<string, unknown> & { action: string }, notDeclared: string[]) => {
    const coords = (value: unknown) => Number(value).toFixed(4)
    const text = body.action === 'location' ? t('deviceControls.done.location', { latitude: coords(body.latitude), longitude: coords(body.longitude) })
      : body.action === 'permission' ? t(`deviceControls.done.permission_${String(body.change)}`, { service: t(`deviceControls.services.${String(body.service)}`) })
      : body.action === 'appearance' ? t('deviceControls.done.appearance', { mode: t(`deviceControls.${String(body.mode)}`) })
      : body.action === 'biometric' ? t('deviceControls.done.biometric', { result: t(`deviceControls.biometric.${String(body.result)}`) })
      : body.action === 'network' ? t(body.offline ? 'deviceControls.done.offline' : 'deviceControls.done.online')
      : t(`deviceControls.done.${body.action}`, { url: body.url ?? '' })
    return notDeclared.length ? `${text} ${t('deviceControls.notDeclared', { permissions: notDeclared.join(', ') })}` : text
  }
  const run = async (id: string, body: Record<string, unknown> & { action: string }) => {
    if (!device) return
    setBusy(id); setResult(null)
    const outcome = await runDeviceControl(projectId, runId, { ...body, platform: device.platform })
    setBusy(null)
    setResult(outcome.ok ? { ok: true, text: done(body, outcome.notDeclared) }
      : { ok: false, text: outcome.reason ? t(`deviceControls.unsupported.${outcome.reason}`, { defaultValue: outcome.error }) : outcome.error || t('deviceControls.failed') })
  }
  const custom = { latitude: Number(latitude), longitude: Number(longitude) }
  const customValid = latitude.trim() !== '' && longitude.trim() !== '' && Math.abs(custom.latitude) <= 90 && Math.abs(custom.longitude) <= 180
  const drive = (from: { latitude: number; longitude: number }) => run('route', { action: 'location_route', speed: 14, points: [from, { latitude: from.latitude + 0.006, longitude: from.longitude + 0.008 }, { latitude: from.latitude + 0.012, longitude: from.longitude + 0.004 }] })

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="form" data-testid="mobile-device-controls">
        <DialogHeader icon={<SlidersHorizontal className="text-accent-info" />}>
          <DialogTitle>{t('deviceControls.title')}</DialogTitle>
          <DialogDescription>{device ? t('deviceControls.description', { device: device.name }) : t('deviceControls.loading')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-0 text-xs">
          {devices && !devices.length && <p className="text-muted-foreground">{t('deviceControls.noDevice')}</p>}
          {devices && devices.length > 1 && platform && (
            <SegmentedControl<'ios' | 'android'> value={platform} label={t('deviceControls.device')} onChange={(value) => { setPlatform(value); setResult(null) }} className="mb-3"
              options={devices.map((entry) => ({ value: entry.platform, label: t(`mobileTest.platform.${entry.platform}`), testId: `device-controls-platform-${entry.platform}` }))} />
          )}
          {device && (
            <>
              <Section icon={<MapPin className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />} title={t('deviceControls.location')}>
                <div className="flex flex-wrap gap-1.5">
                  {PLACES.map((place) => (
                    <Action key={place.id} id={`place-${place.id}`} busy={busy} testId={`device-controls-place-${place.id}`} onClick={() => void run(`place-${place.id}`, { action: 'location', latitude: place.latitude, longitude: place.longitude })}>
                      {t(`deviceControls.places.${place.id}`)}
                    </Action>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Input aria-label={t('deviceControls.latitude')} placeholder={t('deviceControls.latitude')} inputMode="decimal" value={latitude} onChange={(event) => setLatitude(event.target.value)} className="h-7 w-28 text-xs" />
                  <Input aria-label={t('deviceControls.longitude')} placeholder={t('deviceControls.longitude')} inputMode="decimal" value={longitude} onChange={(event) => setLongitude(event.target.value)} className="h-7 w-28 text-xs" />
                  <Action id="custom" busy={busy} disabled={!customValid} testId="device-controls-location-set" onClick={() => void run('custom', { action: 'location', ...custom })}>{t('deviceControls.setLocation')}</Action>
                  <Action id="route" busy={busy} testId="device-controls-route" onClick={() => void drive(customValid ? custom : PLACES[0])}>{t('deviceControls.drive')}</Action>
                  {!reason('location_clear') && <Action id="clear" busy={busy} onClick={() => void run('clear', { action: 'location_clear' })}>{t('deviceControls.clearLocation')}</Action>}
                </div>
              </Section>

              <Section icon={<Link2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />} title={t('deviceControls.link')} unsupported={reason('open_url')}>
                <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); if (url.trim()) void run('url', { action: 'open_url', url: url.trim() }) }}>
                  <Input aria-label={t('deviceControls.linkPlaceholder')} placeholder={t('deviceControls.linkPlaceholder')} value={url} onChange={(event) => setUrl(event.target.value)} className="h-7 min-w-0 flex-1 text-xs" data-testid="device-controls-url" />
                  <Action id="url" busy={busy} disabled={!url.trim()} testId="device-controls-open-url" onClick={() => void run('url', { action: 'open_url', url: url.trim() })}>{t('deviceControls.open')}</Action>
                </form>
              </Section>

              <Section icon={<Bell className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />} title={t('deviceControls.push')} unsupported={reason('push')}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Input aria-label={t('deviceControls.pushTitle')} placeholder={t('deviceControls.pushTitle')} value={pushTitle} onChange={(event) => setPushTitle(event.target.value)} className="h-7 w-40 text-xs" />
                  <Input aria-label={t('deviceControls.pushBody')} placeholder={t('deviceControls.pushBody')} value={pushBody} onChange={(event) => setPushBody(event.target.value)} className="h-7 min-w-0 flex-1 text-xs" />
                  <Action id="push" busy={busy} disabled={!pushTitle.trim() && !pushBody.trim()} testId="device-controls-push" onClick={() => void run('push', { action: 'push', title: pushTitle, body: pushBody })}>{t('deviceControls.send')}</Action>
                </div>
              </Section>

              <Section icon={<ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />} title={t('deviceControls.permissions')}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Select value={service} onValueChange={(value) => setService(value as PermissionService)}>
                    <SelectTrigger className="h-7 w-44 text-xs" aria-label={t('deviceControls.permission')}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {device.permissions.map((entry) => <SelectItem key={entry} value={entry}>{t(`deviceControls.services.${entry}`)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {(['grant', 'revoke', 'reset'] as const).map((change) => (
                    <Action key={change} id={`permission-${change}`} busy={busy} testId={`device-controls-permission-${change}`} onClick={() => void run(`permission-${change}`, { action: 'permission', service, change })}>{t(`deviceControls.${change}`)}</Action>
                  ))}
                </div>
              </Section>

              <Section icon={<Moon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />} title={t('deviceControls.appearance')} unsupported={reason('appearance')}>
                <div className="flex gap-1.5">
                  {(['light', 'dark'] as const).map((mode) => <Action key={mode} id={`appearance-${mode}`} busy={busy} testId={`device-controls-appearance-${mode}`} onClick={() => void run(`appearance-${mode}`, { action: 'appearance', mode })}>{t(`deviceControls.${mode}`)}</Action>)}
                </div>
              </Section>

              <Section icon={<Fingerprint className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />} title={t('deviceControls.biometrics')} unsupported={reason('biometric_match')}>
                <div className="flex flex-wrap gap-1.5">
                  {(['match', 'no_match'] as const).map((value) => <Action key={value} id={`bio-${value}`} busy={busy} testId={`device-controls-biometric-${value}`} onClick={() => void run(`bio-${value}`, { action: 'biometric', result: value })}>{t(`deviceControls.biometric.${value}`)}</Action>)}
                  {!reason('biometric_enroll') && (['enroll', 'unenroll'] as const).map((value) => <Action key={value} id={`bio-${value}`} busy={busy} onClick={() => void run(`bio-${value}`, { action: 'biometric', result: value })}>{t(`deviceControls.biometric.${value}`)}</Action>)}
                </div>
                {reason('biometric_enroll') && <p className="leading-4 text-muted-foreground">{reason('biometric_enroll')}</p>}
              </Section>

              <Section icon={<WifiOff className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />} title={t('deviceControls.network')} unsupported={reason('network')}>
                <div className="flex gap-1.5">
                  <Action id="offline" busy={busy} testId="device-controls-offline" onClick={() => void run('offline', { action: 'network', offline: true })}>{t('deviceControls.offline')}</Action>
                  <Action id="online" busy={busy} testId="device-controls-online" onClick={() => void run('online', { action: 'network', offline: false })}>{t('deviceControls.online')}</Action>
                </div>
              </Section>
            </>
          )}
        </DialogBody>
        <DialogFooter className="min-h-10 text-xs" start={
          <p role="status" data-testid="device-controls-result" data-ok={result ? result.ok : undefined} className={cn('leading-4', !result ? 'text-muted-foreground' : result.ok ? 'text-foreground' : 'text-destructive')}>
            {result ? result.text : t('deviceControls.hint')}
          </p>
        } />
      </DialogContent>
    </Dialog>
  )
}
