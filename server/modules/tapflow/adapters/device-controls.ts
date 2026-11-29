/**
 * Device controls (OpenSpec change `add-mobile-device-controls`): runs a validated command on the simulator or
 * emulator of a launched run — `simctl` for iOS, `adb` for Android — and walks a location route on Android one fix
 * per second (the emulator has no route of its own). One route per device: a new location command stops it.
 */
import { deviceControlPlan, requestedPermissions, routeFixes, shellQuote, type DeviceCommand, type UnsupportedCode } from '../device-controls'
import type { MobilePlatform } from '../mobile-project'
import { adbPath } from './android-toolchain'
import { appIdOf, deviceSerial, execText, type Exec } from './device-identity'

export interface DeviceTarget { platform: MobilePlatform; deviceId: string; deviceName: string; artifactPath: string }
export type DeviceControlOutcome = { ok: true; summary: string; notDeclared?: string[] } | { ok: false; unsupported?: UnsupportedCode; error: string }

export interface DeviceControlsDeps {
  exec?: Exec
  /** A marker in the device's live app log (what was done to the device, next to what the app logged). */
  mark?: (deviceId: string, text: string) => void
  aapt2?: () => string | null
  /** iOS: relaunches the app with its console captured (the app log capture does it). */
  captureConsole?: (deviceId: string) => Promise<{ ok: true } | { ok: false; error: string }>
  /** Interval between the fixes of an Android route. */
  routeStepMs?: number
}

const MAX_ROUTE_FIXES = 3_600

export function createDeviceControls(deps: DeviceControlsDeps = {}) {
  const exec = deps.exec ?? execText
  const routes = new Map<string, ReturnType<typeof setInterval>>()
  const stopRoute = (deviceId: string) => {
    const timer = routes.get(deviceId)
    if (timer) { clearInterval(timer); routes.delete(deviceId) }
  }
  process.once('exit', () => { for (const deviceId of [...routes.keys()]) stopRoute(deviceId) })

  return {
    async run(target: DeviceTarget, command: DeviceCommand): Promise<DeviceControlOutcome> {
      const serial = await deviceSerial(target.platform, target.deviceId, exec)
      if (!serial) return { ok: false, error: `${target.deviceName} is not running.` }
      const needsApp = command.action === 'push' || command.action === 'permission' || command.action === 'open_url'
      const appId = needsApp ? await appIdOf(target.platform, target.artifactPath, exec, deps.aapt2) : ''
      if (needsApp && !appId) return { ok: false, error: 'The app\'s bundle identifier or package could not be read from its build.' }
      const plan = deviceControlPlan(target.platform, command, { id: serial, appId: appId ?? '' })
      if (!plan.ok) return { ok: false, unsupported: plan.code, error: plan.unsupported }
      if (command.action.startsWith('location')) stopRoute(target.deviceId)
      if (command.action === 'capture_console') {
        const captured = deps.captureConsole ? await deps.captureConsole(target.deviceId) : { ok: false as const, error: 'Console capture is not available.' }
        return captured.ok ? { ok: true, summary: plan.summary } : { ok: false, error: captured.error }
      }

      const lastLine = (output: string, code: number) => output.split('\n').map((line) => line.trim()).filter(Boolean).slice(-1)[0] ?? `exit ${code}`
      // Android grants only what the app declares, and `pm grant` of anything else says nothing (exit 0 on API 35):
      // read the manifest's requested permissions first and act on those.
      let steps = plan.steps
      let notDeclared: string[] = []
      if (target.platform === 'android' && command.action === 'permission') {
        const dumpsys = await exec(adbPath(), ['-s', serial, 'shell', `dumpsys package ${shellQuote(appId ?? '')}`], 30_000)
        const declared = requestedPermissions(dumpsys.stdout)
        const asked = [...new Set(steps.map((step) => step.permission!).filter(Boolean))]
        notDeclared = asked.filter((permission) => !declared.has(permission)).map((permission) => permission.replace('android.permission.', ''))
        steps = steps.filter((step) => !step.permission || declared.has(step.permission))
        if (!steps.length) return { ok: false, error: `The app does not declare the ${command.service} permission (${notDeclared.join(', ')}): Android only grants what an app asks for in its manifest.` }
      }
      for (const step of steps) {
        const [tool, args] = step.tool === 'simctl' ? ['/usr/bin/xcrun', ['simctl', ...step.args]] : [adbPath(), step.args]
        const result = await exec(tool, args, 60_000, step.stdin)
        const output = `${result.stdout}\n${result.stderr}`.trim()
        // adb shell reports a failed command on stdout with exit 0 ("Exception occurred…", "Error:").
        const failed = result.code !== 0 || (step.tool === 'adb' && /^(Error|Exception occurred|java\.lang\.\w+Exception|Security exception)/m.test(output))
        if (failed) return { ok: false, error: `${command.action} failed: ${lastLine(output, result.code)}` }
      }
      let summary = plan.summary
      if (command.action === 'permission' && target.platform === 'android') {
        const applied = [...new Set(steps.map((step) => step.permission!.replace('android.permission.', '')))]
        summary = `${summary} (${applied.join(', ')}${notDeclared.length ? `; not declared: ${notDeclared.join(', ')}` : ''})`
      }

      if (command.action === 'location_route' && target.platform === 'android') {
        const fixes = routeFixes(command.points, command.speed).slice(0, MAX_ROUTE_FIXES)
        let index = 0
        const step = () => {
          const fix = fixes[index++]
          if (!fix) { stopRoute(target.deviceId); return }
          void exec(adbPath(), ['-s', serial, 'emu', 'geo', 'fix', String(fix.longitude), String(fix.latitude)], 10_000)
        }
        step()
        const timer = setInterval(step, deps.routeStepMs ?? 1_000)
        timer.unref?.()
        routes.set(target.deviceId, timer)
      }
      deps.mark?.(target.deviceId, `Device: ${summary}`)
      return { ok: true, summary, ...(notDeclared.length ? { notDeclared } : {}) }
    },
    stopRoute,
  }
}
export type DeviceControls = ReturnType<typeof createDeviceControls>
