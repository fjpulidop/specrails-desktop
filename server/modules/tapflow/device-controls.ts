/**
 * Device controls (OpenSpec change `add-mobile-device-controls`), the pure part: what can be done to the simulator or
 * emulator a run launched the app on, validated, and the commands that do it.
 *
 * iOS through `xcrun simctl` (location, deep links, push, privacy, appearance) and the simulator's BiometricKit
 * notifications; Android through `adb` (`emu geo fix`, `am start`, `pm grant|revoke`, `cmd uimode`,
 * `cmd connectivity airplane-mode`, `emu finger touch`). What a platform cannot do is said, never faked.
 */
import type { MobilePlatform } from './mobile-project'

export interface GeoPoint { latitude: number; longitude: number }

export type PermissionService = 'location' | 'location-always' | 'camera' | 'microphone' | 'photos' | 'contacts' | 'calendar' | 'reminders' | 'motion' | 'notifications'
export const PERMISSION_SERVICES: readonly PermissionService[] = ['location', 'location-always', 'camera', 'microphone', 'photos', 'contacts', 'calendar', 'reminders', 'motion', 'notifications']

export type DeviceCommand =
  | { action: 'location'; point: GeoPoint }
  | { action: 'location_route'; points: GeoPoint[]; speed: number }
  | { action: 'location_clear' }
  | { action: 'open_url'; url: string }
  | { action: 'push'; title: string; body: string; data: Record<string, unknown> | null }
  | { action: 'permission'; service: PermissionService; change: 'grant' | 'revoke' | 'reset' }
  | { action: 'appearance'; mode: 'dark' | 'light' }
  | { action: 'biometric'; result: 'match' | 'no_match' | 'enroll' | 'unenroll' }
  | { action: 'network'; offline: boolean }
  | { action: 'capture_console' }

export const DEVICE_ACTIONS = ['location', 'location_route', 'location_clear', 'open_url', 'push', 'permission', 'appearance', 'biometric', 'network', 'capture_console'] as const

const num = (value: unknown) => (typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN)
function point(value: unknown): GeoPoint | null {
  const o = (value ?? {}) as Record<string, unknown>
  const latitude = num(o.latitude ?? o.lat), longitude = num(o.longitude ?? o.lon ?? o.lng)
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null
}

/** A command from a request (HTTP body, MCP arguments), or why it is not one. */
export function parseDeviceCommand(input: Record<string, unknown>): { ok: true; command: DeviceCommand } | { ok: false; error: string } {
  const action = input.action
  switch (action) {
    case 'location': {
      const at = point(input)
      return at ? { ok: true, command: { action, point: at } } : { ok: false, error: 'location needs latitude (-90…90) and longitude (-180…180).' }
    }
    case 'location_route': {
      const raw = Array.isArray(input.points) ? input.points : []
      const points = raw.map(point)
      if (points.length < 2 || points.length > 200 || points.some((entry) => !entry)) return { ok: false, error: 'location_route needs 2 to 200 points, each with latitude and longitude.' }
      const speed = input.speed === undefined ? 14 : num(input.speed)
      if (!Number.isFinite(speed) || speed <= 0 || speed > 340) return { ok: false, error: 'speed is in metres per second (0 < speed ≤ 340).' }
      return { ok: true, command: { action, points: points as GeoPoint[], speed } }
    }
    case 'location_clear': return { ok: true, command: { action } }
    case 'open_url': {
      const url = typeof input.url === 'string' ? input.url.trim() : ''
      if (!/^[a-z][a-z0-9+.-]*:\S+$/i.test(url) || url.length > 2_000) return { ok: false, error: 'open_url needs a URL with a scheme (https://…, myapp://…), without spaces.' }
      return { ok: true, command: { action, url } }
    }
    case 'push': {
      const title = typeof input.title === 'string' ? input.title.trim().slice(0, 200) : ''
      const body = typeof input.body === 'string' ? input.body.trim().slice(0, 1_000) : ''
      const data = input.data && typeof input.data === 'object' && !Array.isArray(input.data) ? input.data as Record<string, unknown> : null
      if (!title && !body && !data) return { ok: false, error: 'push needs a title, a body or data.' }
      if (data && JSON.stringify(data).length > 3_500) return { ok: false, error: 'push data is larger than a push allows (4 KB).' }
      return { ok: true, command: { action, title, body, data } }
    }
    case 'permission': {
      const service = input.service as PermissionService
      const change = input.change ?? 'grant'
      if (!PERMISSION_SERVICES.includes(service)) return { ok: false, error: `permission service is one of ${PERMISSION_SERVICES.join(', ')}.` }
      if (change !== 'grant' && change !== 'revoke' && change !== 'reset') return { ok: false, error: 'permission change is grant, revoke or reset.' }
      return { ok: true, command: { action, service, change } }
    }
    case 'appearance':
      return input.mode === 'dark' || input.mode === 'light' ? { ok: true, command: { action, mode: input.mode } } : { ok: false, error: 'appearance mode is dark or light.' }
    case 'biometric': {
      const result = input.result
      return result === 'match' || result === 'no_match' || result === 'enroll' || result === 'unenroll' ? { ok: true, command: { action, result } } : { ok: false, error: 'biometric result is match, no_match, enroll or unenroll.' }
    }
    case 'capture_console': return { ok: true, command: { action } }
    case 'network':
      return typeof input.offline === 'boolean' ? { ok: true, command: { action, offline: input.offline } } : { ok: false, error: 'network needs offline: true or false.' }
    default:
      return { ok: false, error: `action is one of ${DEVICE_ACTIONS.join(', ')}.` }
  }
}

/** One device command as processes: `simctl` argv (iOS) or `adb` argv (Android). */
/** `permission`: a step that may fail alone (an Android permission the app does not declare). */
export type DeviceStep = { tool: 'simctl' | 'adb'; args: string[]; stdin?: string; permission?: string }
/** Why a platform cannot do something: a stable `code` (a UI translates it) and the reason in English (agents, logs). */
export type UnsupportedCode = 'ios_permission' | 'ios_network' | 'android_location_clear' | 'android_push' | 'android_permission' | 'android_biometric_enroll' | 'android_console'
export type DevicePlan = { ok: true; steps: DeviceStep[]; summary: string } | { ok: false; code: UnsupportedCode; unsupported: string }

/** `adb shell` joins its arguments into one device shell line: quote each one. */
export function shellQuote(arg: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`
}
const adbShell = (serial: string, ...args: string[]): DeviceStep => ({ tool: 'adb', args: ['-s', serial, 'shell', args.map(shellQuote).join(' ')] })
const fixed = (value: number) => Number(value.toFixed(6)).toString()

/** Android runtime permissions per service (a permission the app does not declare is skipped). */
export const ANDROID_PERMISSIONS: Record<PermissionService, string[]> = {
  location: ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
  'location-always': ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_BACKGROUND_LOCATION'],
  camera: ['android.permission.CAMERA'],
  microphone: ['android.permission.RECORD_AUDIO'],
  photos: ['android.permission.READ_MEDIA_IMAGES', 'android.permission.READ_MEDIA_VIDEO', 'android.permission.READ_EXTERNAL_STORAGE'],
  contacts: ['android.permission.READ_CONTACTS', 'android.permission.WRITE_CONTACTS'],
  calendar: ['android.permission.READ_CALENDAR', 'android.permission.WRITE_CALENDAR'],
  reminders: [],
  motion: ['android.permission.ACTIVITY_RECOGNITION'],
  notifications: ['android.permission.POST_NOTIFICATIONS'],
}

/** iOS privacy services `simctl privacy` knows (camera and notifications it cannot set). */
const IOS_PRIVACY: Partial<Record<PermissionService, string>> = {
  location: 'location', 'location-always': 'location-always', microphone: 'microphone', photos: 'photos', contacts: 'contacts', calendar: 'calendar', reminders: 'reminders', motion: 'motion',
}

/**
 * The commands for `command` on a device: its UDID (iOS) or adb serial (Android), and the app's bundle id / package.
 * A location route on Android is not a command (the emulator takes one fix at a time): the adapter walks it.
 */
export function deviceControlPlan(platform: MobilePlatform, command: DeviceCommand, device: { id: string; appId: string }): DevicePlan {
  const { id, appId } = device
  if (platform === 'ios') {
    switch (command.action) {
      case 'location': return { ok: true, steps: [{ tool: 'simctl', args: ['location', id, 'set', `${fixed(command.point.latitude)},${fixed(command.point.longitude)}`] }], summary: `Location set to ${fixed(command.point.latitude)}, ${fixed(command.point.longitude)}` }
      case 'location_route': return { ok: true, steps: [{ tool: 'simctl', args: ['location', id, 'start', `--speed=${command.speed}`, ...command.points.map((p) => `${fixed(p.latitude)},${fixed(p.longitude)}`)] }], summary: `Moving along ${command.points.length} points at ${command.speed} m/s` }
      case 'location_clear': return { ok: true, steps: [{ tool: 'simctl', args: ['location', id, 'clear'] }], summary: 'Simulated location cleared' }
      case 'open_url': return { ok: true, steps: [{ tool: 'simctl', args: ['openurl', id, command.url] }], summary: `Opened ${command.url}` }
      case 'push': {
        const alert = command.title || command.body ? { alert: { ...(command.title ? { title: command.title } : {}), ...(command.body ? { body: command.body } : {}) }, sound: 'default' } : { 'content-available': 1 }
        const payload = { ...(command.data ?? {}), aps: alert }
        return { ok: true, steps: [{ tool: 'simctl', args: ['push', id, appId, '-'], stdin: JSON.stringify(payload) }], summary: `Push sent${command.title ? `: ${command.title}` : ''}` }
      }
      case 'permission': {
        const service = IOS_PRIVACY[command.service]
        if (!service) return { ok: false, code: 'ios_permission', unsupported: `The iOS Simulator cannot set the ${command.service} permission from outside the app (the app asks, and the person answers on the device).` }
        return { ok: true, steps: [{ tool: 'simctl', args: ['privacy', id, command.change, service, appId] }], summary: `${command.service}: ${command.change === 'grant' ? 'granted' : command.change === 'revoke' ? 'revoked' : 'reset (asks again)'}` }
      }
      case 'appearance': return { ok: true, steps: [{ tool: 'simctl', args: ['ui', id, 'appearance', command.mode] }], summary: `Appearance: ${command.mode}` }
      case 'biometric': {
        if (command.result === 'enroll' || command.result === 'unenroll') {
          const value = command.result === 'enroll' ? '1' : '0'
          return { ok: true, steps: [
            { tool: 'simctl', args: ['spawn', id, 'notifyutil', '-s', 'com.apple.BiometricKit.enrollmentChanged', value] },
            { tool: 'simctl', args: ['spawn', id, 'notifyutil', '-p', 'com.apple.BiometricKit.enrollmentChanged'] },
          ], summary: command.result === 'enroll' ? 'Face ID / Touch ID enrolled' : 'Face ID / Touch ID not enrolled' }
        }
        const outcome = command.result === 'match' ? 'match' : 'nomatch'
        // Face ID ("pearl") and Touch ID ("fingerTouch"): the simulator listens to the one its model has.
        return { ok: true, steps: [
          { tool: 'simctl', args: ['spawn', id, 'notifyutil', '-p', `com.apple.BiometricKit_Sim.pearl.${outcome}`] },
          { tool: 'simctl', args: ['spawn', id, 'notifyutil', '-p', `com.apple.BiometricKit_Sim.fingerTouch.${outcome}`] },
        ], summary: command.result === 'match' ? 'Biometric match' : 'Biometric no match' }
      }
      // Done by the app log capture (a relaunch with stdout/stderr redirected), not by a simctl step here.
      case 'capture_console': return { ok: true, steps: [], summary: 'Relaunched capturing print() output (stdout and stderr)' }
      case 'network':
        return { ok: false, code: 'ios_network', unsupported: 'An iOS Simulator shares the Mac\'s network: taking only it offline needs Tapflow\'s network filter. The person can use "Take device offline" in the device window.' }
    }
  }
  switch (command.action) {
    case 'location': return { ok: true, steps: [{ tool: 'adb', args: ['-s', id, 'emu', 'geo', 'fix', fixed(command.point.longitude), fixed(command.point.latitude)] }], summary: `Location set to ${fixed(command.point.latitude)}, ${fixed(command.point.longitude)}` }
    case 'location_route': return { ok: true, steps: [], summary: `Moving along ${command.points.length} points at ${command.speed} m/s` }
    case 'location_clear': return { ok: false, code: 'android_location_clear', unsupported: 'The Android emulator keeps its last location; set another one instead.' }
    case 'open_url': return { ok: true, steps: [adbShell(id, 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', command.url, appId)], summary: `Opened ${command.url}` }
    case 'push': return { ok: false, code: 'android_push', unsupported: 'Android push notifications come from Firebase Cloud Messaging: send a test message to the app\'s FCM token (Firebase console › Messaging).' }
    case 'permission': {
      const permissions = ANDROID_PERMISSIONS[command.service]
      if (!permissions.length) return { ok: false, code: 'android_permission', unsupported: `Android has no ${command.service} permission.` }
      const steps = command.change === 'reset'
        ? permissions.flatMap((permission) => [{ ...adbShell(id, 'pm', 'revoke', appId, permission), permission }, { ...adbShell(id, 'pm', 'clear-permission-flags', appId, permission, 'user-set', 'user-fixed'), permission }])
        : permissions.map((permission) => ({ ...adbShell(id, 'pm', command.change, appId, permission), permission }))
      return { ok: true, steps, summary: `${command.service}: ${command.change === 'grant' ? 'granted' : command.change === 'revoke' ? 'revoked' : 'reset (asks again)'}` }
    }
    case 'appearance': return { ok: true, steps: [adbShell(id, 'cmd', 'uimode', 'night', command.mode === 'dark' ? 'yes' : 'no')], summary: `Appearance: ${command.mode}` }
    case 'biometric':
      if (command.result === 'enroll' || command.result === 'unenroll') return { ok: false, code: 'android_biometric_enroll', unsupported: 'Enroll a fingerprint once in the emulator\'s Settings › Security (touch the sensor from the emulator\'s Fingerprint control); then match and no match work.' }
      // Finger 1 is the one enrolled first; another id is a finger the emulator does not know.
      return { ok: true, steps: [{ tool: 'adb', args: ['-s', id, 'emu', 'finger', 'touch', command.result === 'match' ? '1' : '9'] }], summary: command.result === 'match' ? 'Fingerprint match' : 'Fingerprint no match' }
    case 'network': return { ok: true, steps: [adbShell(id, 'cmd', 'connectivity', 'airplane-mode', command.offline ? 'enable' : 'disable')], summary: command.offline ? 'Offline (airplane mode)' : 'Online' }
    case 'capture_console': return { ok: false, code: 'android_console', unsupported: 'Android already writes System.out (println) to logcat: it is in the app log.' }
  }
}

/** The permissions an Android app declares (`dumpsys package <pkg>`, its "requested permissions:" block). */
export function requestedPermissions(dumpsys: string): Set<string> {
  const lines = dumpsys.split('\n')
  const start = lines.findIndex((line) => line.trim() === 'requested permissions:')
  const found = new Set<string>()
  if (start < 0) return found
  const indent = lines[start]!.search(/\S/)
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || line.search(/\S/) <= indent) break
    found.add(line.trim().split(':')[0]!.trim())
  }
  return found
}

/** Metres between two points (haversine): a route's legs, walked one fix per second on Android. */
export function distanceMetres(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180, r = 6_371_000
  const dLat = (b.latitude - a.latitude) * rad, dLon = (b.longitude - a.longitude) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The fixes of a route, one per `stepSeconds` at `speed` m/s, ending at the last point. */
export function routeFixes(points: GeoPoint[], speed: number, stepSeconds = 1): GeoPoint[] {
  const fixes: GeoPoint[] = [points[0]!]
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1]!, to = points[index]!
    const steps = Math.max(1, Math.round(distanceMetres(from, to) / (speed * stepSeconds)))
    for (let step = 1; step <= steps; step++) {
      const f = step / steps
      fixes.push({ latitude: from.latitude + (to.latitude - from.latitude) * f, longitude: from.longitude + (to.longitude - from.longitude) * f })
    }
  }
  return fixes
}

const SAMPLES: DeviceCommand[] = [
  { action: 'location', point: { latitude: 0, longitude: 0 } },
  { action: 'location_route', points: [{ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0.001 }], speed: 1 },
  { action: 'location_clear' },
  { action: 'open_url', url: 'https://example.com' },
  { action: 'push', title: 't', body: '', data: null },
  { action: 'appearance', mode: 'dark' },
  { action: 'biometric', result: 'match' },
  { action: 'biometric', result: 'enroll' },
  { action: 'network', offline: true },
  { action: 'capture_console' },
]

/** What a platform's device can do: per action, null (supported) or why not; and the permission services it sets. */
export function deviceControlSupport(platform: MobilePlatform): { actions: Record<string, string | null>; codes: Record<string, UnsupportedCode>; permissions: PermissionService[] } {
  const actions: Record<string, string | null> = {}
  const codes: Record<string, UnsupportedCode> = {}
  for (const sample of SAMPLES) {
    const key = sample.action === 'biometric' ? `biometric_${sample.result === 'enroll' ? 'enroll' : 'match'}` : sample.action
    const plan = deviceControlPlan(platform, sample, { id: 'device', appId: 'app' })
    actions[key] = plan.ok ? null : plan.unsupported
    if (!plan.ok) codes[key] = plan.code
  }
  const permissions = PERMISSION_SERVICES.filter((service) => deviceControlPlan(platform, { action: 'permission', service, change: 'grant' }, { id: 'device', appId: 'app' }).ok)
  return { actions, codes, permissions }
}
