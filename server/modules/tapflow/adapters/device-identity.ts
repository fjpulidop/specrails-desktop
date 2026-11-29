/**
 * Who a run's device and app are, for the commands that act on them outside Tapflow (live reload, device controls):
 * the adb serial of an emulator Tapflow names by its AVD, and the app's bundle id / package read from the build.
 */
import { execFile } from 'node:child_process'
import path from 'node:path'
import type { MobilePlatform } from '../mobile-project'
import { aapt2Path, adbPath } from './android-toolchain'
import { runningEmulators } from './delivery'

export type ExecResult = { code: number; stdout: string; stderr: string }
export type Exec = (command: string, args: string[], timeoutMs: number, stdin?: string, env?: Record<string, string>) => Promise<ExecResult>

export const execText: Exec = (command, args, timeoutMs, stdin, env) => new Promise((resolve) => {
  const child = execFile(command, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, ...(env ? { env: { ...process.env, ...env } } : {}) }, (error, stdout, stderr) => {
    const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0
    resolve({ code, stdout: String(stdout), stderr: String(stderr) })
  })
  if (stdin !== undefined) { child.stdin?.end(stdin) }
})

/** A device as `simctl`, adb and `flutter -d` name it: a simulator's UDID, an emulator's serial for its AVD name. */
export async function deviceSerial(platform: MobilePlatform, deviceId: string, exec: Exec = execText): Promise<string | null> {
  if (platform === 'ios') return deviceId
  const avd = deviceId.replace(/^avd:/, '')
  if (avd.startsWith('emulator-')) return avd
  const emulators = await runningEmulators(async (args, timeoutMs) => (await exec(adbPath(), args, timeoutMs)).stdout).catch(() => [])
  return emulators.find((emulator) => emulator.name === avd)?.serial ?? null
}

/** The app's bundle id (iOS `.app`) or package (Android `.apk`), or null when the build does not say. */
export async function appIdOf(platform: MobilePlatform, artifactPath: string, exec: Exec = execText, aapt2: () => string | null = aapt2Path): Promise<string | null> {
  if (platform === 'ios') {
    const plist = await exec('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', path.join(artifactPath, 'Info.plist')], 10_000)
    return plist.code === 0 && plist.stdout.trim() ? plist.stdout.trim() : null
  }
  const tool = aapt2()
  if (!tool) return null
  const out = await exec(tool, ['dump', 'packagename', artifactPath], 15_000)
  return out.stdout.trim().split('\n')[0]?.trim() || null
}
