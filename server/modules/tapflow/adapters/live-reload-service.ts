/**
 * Live reload for routes and MCP (OpenSpec change `add-mobile-live-reload`): the reload state of a run's devices,
 * and applying the working copy's code to the app a run launched. A run is read through its project's database, so
 * another project's run is not found; a device a newer run took over is refused.
 */
import type { ProjectContext } from '../../../project-registry'
import type { MobilePlatform } from '../mobile-project'
import type { LiveReload, LiveReloadView, ReloadOutcome } from './live-reload'
import { runDevice } from './mobile-offer'

export type ReloadRequestResult =
  | { ok: true; outcome: ReloadOutcome; view: LiveReloadView | null }
  | { ok: false; status: number; code: string; error: string }

export function createLiveReloadService(liveReload: () => LiveReload) {
  return {
    /** The run's followed devices (null: no such run in this project). */
    views(c: Pick<ProjectContext, 'db'>, runId: string): LiveReloadView[] | null {
      if (!runDevice(c, runId)) return null
      return liveReload().views(runId)
    },

    async reload(c: Pick<ProjectContext, 'db'>, input: { runId: string; platform?: MobilePlatform; full?: boolean }): Promise<ReloadRequestResult> {
      const device = runDevice(c, input.runId, input.platform)
      if (!device) return { ok: false, status: 404, code: 'no_device', error: 'This run has no app running on a device (it is still building, or it failed).' }
      const view = liveReload().view(device.deviceId)
      if (!view) return { ok: false, status: 409, code: 'not_followed', error: `The app on ${device.name} is no longer followed (Specrails restarted, or the device went away): run Test in Mobile Device again.` }
      if (view.runId !== input.runId) return { ok: false, status: 409, code: 'superseded', error: `A newer run uses ${device.name}: reload that run instead.` }
      const pending = liveReload().reload(device.deviceId, { full: input.full === true })
      if (!pending) return { ok: false, status: 409, code: 'not_followed', error: 'The app is no longer followed.' }
      const outcome = await pending
      return { ok: true, outcome, view: liveReload().view(device.deviceId) }
    },
  }
}
export type LiveReloadService = ReturnType<typeof createLiveReloadService>
