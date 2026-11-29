/**
 * Live reload (OpenSpec change `add-mobile-live-reload`), the pure part: how each stack sees an edit without a full
 * run, where a Flutter app's VM service is, and what a failed reload said.
 *
 * - React Native and Expo: Fast Refresh through Metro (it watches the working copy; a reload is a message to it).
 * - Flutter: hot reload through `flutter attach` to the debug app on the device (its VM service URL is in the app's
 *   log), on every saved `.dart` file under `lib/`.
 * - Native (Xcode, Gradle): an incremental build, then the app reinstalled and relaunched on the same device.
 */
import type { MobileStack } from './mobile-project'

export type LiveReloadMode = 'fast-refresh' | 'hot-reload' | 'rebuild'

export function liveReloadModeFor(stack: MobileStack): LiveReloadMode {
  if (stack === 'react-native' || stack === 'expo') return 'fast-refresh'
  if (stack === 'flutter') return 'hot-reload'
  return 'rebuild'
}

/** The newest VM service URL a Flutter debug app logged ("The Dart VM service is listening on http://…/token=/"). */
export function dartVmServiceUrl(messages: Iterable<string>): string | null {
  let found: string | null = null
  for (const message of messages) {
    const match = /Dart VM service is listening on (https?:\/\/[^\s]+)/.exec(message)
    if (match) found = match[1]!
  }
  return found
}

/** Source files whose change a hot reload picks up (generated and hidden files left out). */
export function isHotReloadSource(relative: string): boolean {
  if (!relative.endsWith('.dart')) return false
  if (relative.split(/[\\/]/).some((part) => part.startsWith('.'))) return false
  return !/\.(g|freezed|mocks)\.dart$/.test(relative)
}

/**
 * The compile errors in what `flutter attach` printed while it reloaded ("lib/main.dart:12:5: Error: …"), each with
 * the lines that explain it, at most `limit`.
 */
export function hotReloadErrors(lines: readonly string[], limit = 5): string[] {
  const errors: string[] = []
  for (let index = 0; index < lines.length && errors.length < limit; index++) {
    const line = lines[index]!.trimEnd()
    if (!/^[^\s:][^:]*\.dart:\d+:\d+: Error: /.test(line)) continue
    const detail = [line]
    for (let next = index + 1; next < lines.length && detail.length < 4; next++) {
      const more = lines[next]!.trimEnd()
      if (!more || /\.dart:\d+:\d+: (Error|Warning|Context): /.test(more)) break
      detail.push(more)
    }
    errors.push(detail.join('\n'))
  }
  return errors
}

/**
 * An exception the app threw right after a reload (Flutter prints "══╡ EXCEPTION CAUGHT BY WIDGETS LIBRARY ╞══", then
 * "The following … was thrown building …:" and the message): that message, or null. The reload compiled, but the
 * screen shows an error.
 */
export function reloadRuntimeError(lines: readonly string[]): string | null {
  const start = lines.findIndex((line) => /EXCEPTION CAUGHT BY/.test(line))
  if (start < 0) return null
  const message: string[] = []
  for (const raw of lines.slice(start + 1)) {
    const line = raw.replace(/^flutter: /, '').trim()
    if (!line) { if (message.length) break; continue }
    if (/^(═|When the exception was thrown|The relevant error-causing widget)/.test(line)) break
    message.push(line)
    if (message.length >= 4) break
  }
  return message.join('\n') || 'The app threw an exception after the reload.'
}

/** "Reloaded 3 of 512 libraries in 640ms (…)": what the reload says it did, without its timing details. */
export function hotReloadSummary(message: string): string {
  return message.replace(/\s*\(compile:.*\)\.?$/, '').trim()
}
