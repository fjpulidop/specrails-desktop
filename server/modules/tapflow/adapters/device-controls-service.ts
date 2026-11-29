/**
 * Device controls for routes and MCP (OpenSpec change `add-mobile-device-controls`): what a launched run's device
 * can do, and doing it. The run is read through its project's database, so another project's run is not found.
 */
import type { ProjectContext } from '../../../project-registry'
import { deviceControlSupport, parseDeviceCommand } from '../device-controls'
import type { MobilePlatform } from '../mobile-project'
import type { DeviceControls } from './device-controls'
import { runDevice } from './mobile-offer'
import { createMobileRunsStore } from './mobile-runs-store'

export type DeviceControlResult =
  | { ok: true; summary: string; notDeclared?: string[]; device: { name: string; platform: MobilePlatform } }
  | { ok: false; status: number; code: string; reason?: string; error: string }

export function createDeviceControlsService(controls: () => DeviceControls) {
  const locate = (c: Pick<ProjectContext, 'db'>, runId: string, platform?: MobilePlatform) => {
    const device = runDevice(c, runId, platform)
    if (!device) return null
    const artifact = createMobileRunsStore(c.db).get(runId)?.artifacts.find((candidate) => candidate.platform === device.platform)
    return artifact ? { device, artifactPath: artifact.path } : null
  }
  return {
    /** The run's devices and what each can do (null: no running device in this project's run). */
    capabilities(c: Pick<ProjectContext, 'db'>, runId: string) {
      const devices = (['ios', 'android'] as const).flatMap((platform) => {
        const found = locate(c, runId, platform)
        return found ? [{ platform, name: found.device.name, ...deviceControlSupport(platform) }] : []
      })
      return devices.length ? devices : null
    },

    async run(c: Pick<ProjectContext, 'db'>, input: { runId: string; platform?: MobilePlatform; command: Record<string, unknown> }): Promise<DeviceControlResult> {
      const parsed = parseDeviceCommand(input.command)
      if (!parsed.ok) return { ok: false, status: 400, code: 'invalid_input', error: parsed.error }
      const found = locate(c, input.runId, input.platform)
      if (!found) return { ok: false, status: 404, code: 'no_device', error: 'This run has no app running on a device (it is still building, or it failed).' }
      const outcome = await controls().run({ platform: found.device.platform, deviceId: found.device.deviceId, deviceName: found.device.name, artifactPath: found.artifactPath }, parsed.command)
      if (!outcome.ok) return { ok: false, status: outcome.unsupported ? 422 : 409, code: outcome.unsupported ? 'unsupported' : 'device_error', ...(outcome.unsupported ? { reason: outcome.unsupported } : {}), error: outcome.error }
      return { ok: true, summary: outcome.summary, ...(outcome.notDeclared ? { notDeclared: outcome.notDeclared } : {}), device: { name: found.device.name, platform: found.device.platform } }
    },
  }
}
export type DeviceControlsService = ReturnType<typeof createDeviceControlsService>
