/**
 * The app's own CPU and memory while it runs on a device (OpenSpec change `add-mobile-app-debug`): sampled every
 * 2 seconds from the process the app log capture follows (relaunches included), kept for the last 30 minutes.
 * iOS: the simulator app is a Mac process, so `ps` for its CPU time and `footprint` for the memory Xcode's gauge shows
 * (~70 ms; resident size misses compressed memory: 48 MB against a 214 MB footprint, measured). Android: `/proc/<pid>/stat` for CPU and `dumpsys meminfo` TOTAL PSS for memory
 * (every fifth sample), through adb.
 */
import { cpuPercent, parseFootprint, parseMacPs, parseMeminfoPss, parseProcStat, type PerfSample } from '../app-debug'
import type { MobilePlatform } from '../mobile-project'
import { adbPath } from './android-toolchain'
import { execText, type Exec } from './device-identity'

export interface FollowedApp { sessionId: string; platform: MobilePlatform; appId: string; pid: number | null; serial: string | null }

export interface AppPerfDeps {
  /** The app the device's live log session follows (null once it ended). */
  appOn: (deviceId: string) => FollowedApp | null
  exec?: Exec
  now?: () => number
  intervalMs?: number
  windowMs?: number
}

const ANDROID_TICKS_PER_SECOND = 100

export function createAppPerf(deps: AppPerfDeps) {
  const exec = deps.exec ?? execText
  const now = deps.now ?? Date.now
  const windowMs = deps.windowMs ?? 30 * 60_000
  const memoryTurns = new Map<string, number>()
  const lastPss = new Map<string, number>()
  const devices = new Map<string, { runId: string; samples: PerfSample[]; last: { pid: number; t: number; cpuSeconds: number } | null; timer: ReturnType<typeof setInterval>; sampling: boolean }>()

  const read = async (app: FollowedApp, pid: number): Promise<{ cpuSeconds: number; memory: number } | null> => {
    if (app.platform === 'ios') {
      const [cpu, memory] = await Promise.all([exec('/bin/ps', ['-o', 'cputime=,rss=', '-p', String(pid)], 5_000), exec('/usr/bin/footprint', ['-p', String(pid), '-f', 'bytes'], 5_000)])
      const parsed = cpu.code === 0 ? parseMacPs(cpu.stdout) : null
      if (!parsed) return null
      return { cpuSeconds: parsed.cpuSeconds, memory: parseFootprint(memory.stdout) ?? parsed.rssKb * 1024 }
    }
    if (!app.serial) return null
    const out = await exec(adbPath(), ['-s', app.serial, 'shell', `cat /proc/${pid}/stat /proc/${pid}/status`], 5_000)
    const parsed = out.code === 0 ? parseProcStat(out.stdout) : null
    if (!parsed) return null
    // PSS (what Android Studio shows) costs ~0.25 s on the device: every fifth sample, the resident size meanwhile.
    const key = `${app.serial}:${pid}`
    const due = (memoryTurns.get(key) ?? 0) % 5 === 0
    memoryTurns.set(key, (memoryTurns.get(key) ?? 0) + 1)
    if (due && app.appId) {
      const meminfo = await exec(adbPath(), ['-s', app.serial, 'shell', `dumpsys meminfo ${app.appId}`], 10_000)
      const pss = parseMeminfoPss(meminfo.stdout)
      if (pss) lastPss.set(key, pss)
    }
    return { cpuSeconds: parsed.cpuTicks / ANDROID_TICKS_PER_SECOND, memory: lastPss.get(key) ?? parsed.rssKb * 1024 }
  }

  const stop = (deviceId: string) => {
    const entry = devices.get(deviceId)
    if (!entry) return
    clearInterval(entry.timer)
    devices.delete(deviceId)
  }
  process.once('exit', () => { for (const deviceId of [...devices.keys()]) stop(deviceId) })

  return {
    /** Samples the app a run launched on a device until another run takes the device or its log session ends. */
    follow(deviceId: string, runId: string): void {
      stop(deviceId)
      const entry = {
        runId, samples: [] as PerfSample[], last: null as { pid: number; t: number; cpuSeconds: number } | null, sampling: false,
        timer: setInterval(() => {
          if (entry.sampling) return
          const app = deps.appOn(deviceId)
          if (!app) { stop(deviceId); return }
          if (!app.pid) return
          const pid = app.pid
          entry.sampling = true
          void read(app, pid).then((reading) => {
            if (!reading || devices.get(deviceId) !== entry) return
            const t = now()
            const previous = entry.last && entry.last.pid === pid ? entry.last : null
            entry.samples.push({ t, pid, cpu: cpuPercent(previous, { t, cpuSeconds: reading.cpuSeconds }), memory: reading.memory })
            entry.last = { pid, t, cpuSeconds: reading.cpuSeconds }
            while (entry.samples.length && entry.samples[0]!.t < t - windowMs) entry.samples.shift()
          }).catch(() => undefined).finally(() => { entry.sampling = false })
        }, deps.intervalMs ?? 2_000),
      }
      entry.timer.unref?.()
      devices.set(deviceId, entry)
    },
    /** The device's samples for a run (null: not sampled, or a newer run took the device). */
    samples(deviceId: string, runId: string): PerfSample[] | null {
      const entry = devices.get(deviceId)
      return entry && entry.runId === runId ? entry.samples : null
    },
    stop,
  }
}
export type AppPerf = ReturnType<typeof createAppPerf>
