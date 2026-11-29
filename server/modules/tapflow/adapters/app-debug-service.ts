/**
 * Debugging a launched app for routes and MCP (OpenSpec change `add-mobile-app-debug`): its CPU and memory, and
 * (iOS) its network requests read from its log session. The run is read through its project's database, so another
 * project's run is not found.
 */
import type { ProjectContext } from '../../../project-registry'
import { networkDigest, networkRequests, summarizePerf, type NetworkRequest, type PerfSample } from '../app-debug'
import type { MobilePlatform } from '../mobile-project'
import type { AppLogCapture } from './app-log-capture'
import type { AppPerf } from './app-perf'
import { mobileTestRunView } from './mobile-offer'

type RunDevice = { platform: MobilePlatform; name: string; id: string; logSessionId?: string }
type Failure = { ok: false; status: number; code: string; error: string }

/** At most `max` points, evenly picked (the last one kept): a chart needs no more. */
function downsample(samples: PerfSample[], max = 300): PerfSample[] {
  if (samples.length <= max) return samples
  const step = samples.length / max
  const picked = Array.from({ length: max - 1 }, (_value, index) => samples[Math.floor(index * step)]!)
  return [...picked, samples.at(-1)!]
}

export function createAppDebugService(deps: { perf: () => AppPerf; logs: () => Pick<AppLogCapture, 'read'> }) {
  const deviceOf = (c: Pick<ProjectContext, 'db'>, runId: string, platform?: MobilePlatform): RunDevice | Failure => {
    const view = mobileTestRunView(c, runId)
    if (!view) return { ok: false, status: 404, code: 'not_found', error: 'Mobile test run not found' }
    const devices = ((view as { devices?: RunDevice[] }).devices ?? []).filter((device) => !platform || device.platform === platform)
    return devices[0] ?? { ok: false, status: 409, code: 'no_device', error: 'This run has no app running on a device (it is still building, or it failed).' }
  }

  return {
    perf(c: Pick<ProjectContext, 'db'>, input: { runId: string; platform?: MobilePlatform }) {
      const device = deviceOf(c, input.runId, input.platform)
      if ('ok' in device) return device
      const samples = deps.perf().samples(device.id, input.runId)
      if (!samples) return { ok: false as const, status: 409, code: 'not_sampled', error: `The app on ${device.name} is not being measured (Specrails restarted, or a newer run uses the device): run Test in Mobile Device again.` }
      return { ok: true as const, device: { name: device.name, platform: device.platform }, summary: summarizePerf(samples), samples: downsample(samples) }
    },

    network(c: Pick<ProjectContext, 'db'>, input: { runId: string; platform?: MobilePlatform; failedOnly?: boolean; query?: string; limit?: number }) {
      const device = deviceOf(c, input.runId, input.platform)
      if ('ok' in device) return device
      if (device.platform !== 'ios') return { ok: false as const, status: 422, code: 'unsupported', reason: 'android_network', error: 'Android apps do not log their requests: read them in Android Studio\'s Network Inspector, or log them from the app (an OkHttp logging interceptor) and read mobile_logs.' }
      const session = device.logSessionId ? deps.logs().read(device.logSessionId) : null
      if (!session) return { ok: false as const, status: 409, code: 'no_log', error: 'This run recorded no app log, so its requests are not known.' }
      let requests: NetworkRequest[] = networkRequests(session.entries.filter((entry) => entry.tag.startsWith('com.apple.CFNetwork') || entry.tag.startsWith('com.apple.network')))
      const digest = networkDigest(requests)
      if (input.failedOnly) requests = requests.filter((request) => request.outcome === 'failure' || (request.status !== null && request.status >= 400))
      const query = input.query?.trim().toLowerCase()
      if (query) requests = requests.filter((request) => (request.url ?? '').toLowerCase().includes(query) || String(request.status ?? '').includes(query))
      const limit = Math.min(Math.max(input.limit ?? 200, 1), 500)
      return { ok: true as const, device: { name: device.name, platform: device.platform }, live: session.live, digest, requests: requests.slice(-limit), truncated: requests.length > limit }
    },
  }
}
export type AppDebugService = ReturnType<typeof createAppDebugService>
