/** Core majors this Desktop can drive. Core 7 is sessions, host verification,
 * slots and the rules inventory (integration contract 6.0); Cores 4 to 6 remain
 * readable for installed apps, and what Desktop uses of any Core is gated by the
 * capabilities it reports. The runtime resolver selects the newest usable
 * compatible package and never downgrades the Core an update activated. */
export const SUPPORTED_CORE_MAJORS: readonly number[] = [4, 5, 6, 7]

export function isSupportedCoreVersion(version: string): boolean {
  return SUPPORTED_CORE_MAJORS.includes(Number(version.split('.')[0]))
}

/**
 * The Desktop level this build provides. A Core states the lowest level it works
 * with in package.json `engines["specrails-desktop-level"]` (">=N"), published in
 * the npm registry metadata, and Desktop installs only Cores whose level it meets.
 * It is a whole number, not the Desktop version, so a Core can require a Desktop
 * that is not released yet.
 *
 * Raise it when Desktop gains something a later Core may rely on and an older
 * Desktop lacks; a Core that relies on it then declares the new level. Raising it
 * changes nothing for Cores already published: they declare a lower level or none.
 * Level 2: Desktop drives a Core without its engine or installer (Core 7).
 */
export const DESKTOP_LEVEL = 2
const DESKTOP_LEVEL_ENGINE = 'specrails-desktop-level'

/**
 * The Desktop level a Core requires, read from its `engines`: 0 when it declares
 * none (every Core published before the level existed), null when the value is
 * not the ">=N" form (unreadable: never installed on its own).
 */
export function coreDesktopLevel(engines: unknown): number | null {
  if (!engines || typeof engines !== 'object') return 0
  const value = (engines as Record<string, unknown>)[DESKTOP_LEVEL_ENGINE]
  if (value === undefined) return 0
  const match = typeof value === 'string' ? /^\s*>=\s*(\d+)\s*$/.exec(value) : null
  return match ? Number(match[1]) : null
}

/** Whether this Desktop meets the level a Core declares in its `engines`. */
export function coreFitsDesktop(engines: unknown, level: number = DESKTOP_LEVEL): boolean {
  const required = coreDesktopLevel(engines)
  return required !== null && required <= level
}
