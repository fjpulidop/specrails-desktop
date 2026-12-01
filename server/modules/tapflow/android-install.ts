/**
 * Why an Android device refused an APK because of an app it already has, the pure part (OpenSpec change
 * `explain-android-install-conflict`): the package to remove, and the failure in plain words. The person decides
 * to remove it (its data on the device goes with it); nothing here removes anything.
 */
export interface InstallConflict {
  /** `duplicate-permission`: another app owns a permission this one declares. `signature`: the same app, signed with another key. */
  kind: 'duplicate-permission' | 'signature'
  /** The installed package in the way. */
  package: string
  /** The package being installed, when the device named it. */
  installing: string | null
  permission: string | null
}

const PACKAGE = '[A-Za-z][A-Za-z0-9_]*(?:\\.[A-Za-z0-9_]+)+'
const DUPLICATE = new RegExp(`INSTALL_FAILED_DUPLICATE_PERMISSION[^\\n]*?Package (${PACKAGE}) attempting to redeclare permission (\\S+) already owned by (${PACKAGE})`)
const SIGNATURE = new RegExp(`INSTALL_FAILED_UPDATE_INCOMPATIBLE[^\\n]*?[Pp]ackage (${PACKAGE}) signatures do not match`)

/** A valid Android package name (what `adb uninstall` is given). */
export const isPackageName = (text: string): boolean => text.length <= 255 && new RegExp(`^${PACKAGE}$`).test(text)

/** The installed app in the way of an install, from the device's refusal; null for another failure. */
export function installConflict(text: string): InstallConflict | null {
  const duplicate = DUPLICATE.exec(text)
  if (duplicate) return { kind: 'duplicate-permission', installing: duplicate[1]!, permission: duplicate[2]!, package: duplicate[3]! }
  const signature = SIGNATURE.exec(text)
  if (signature) return { kind: 'signature', installing: signature[1]!, permission: null, package: signature[1]! }
  return null
}

/** The refusal in plain words: which app is in the way, why, and what removing it costs. */
export function installConflictMessage(conflict: InstallConflict, device: string): string {
  const why = conflict.kind === 'signature'
    ? `${device} already has ${conflict.package} signed with another key, and Android does not replace an app with one signed differently.`
    : `${device} already has another app, ${conflict.package}, that owns the permission ${conflict.permission} this app declares, and Android lets only one app declare it.`
  return `${why} Uninstall ${conflict.package} from ${device} (its data on that device is lost) and run the test again.`
}

/**
 * Whether the device's user has not been unlocked since it booted (`adb shell dumpsys user`), OpenSpec change
 * `explain-locked-android-device`. Until then Android resolves only direct-boot-aware components, so an app's
 * launcher activity is "not found" although it is installed.
 */
export function userLocked(dumpsysUser: string): boolean {
  const started = /Started users state:\s*\[([^\]]*)\]/.exec(dumpsysUser)
  if (started) return /=RUNNING_LOCKED\b/.test(started[1]!)
  return /\bState:\s*RUNNING_LOCKED\b/.test(dumpsysUser)
}

/** A launch refused because no activity resolved: what Tapflow and `adb` say for it. */
export const noLaunchableActivity = (text: string): boolean => /No launchable activity|No activity found|unable to resolve Intent/i.test(text)

export function lockedDeviceMessage(device: string): string {
  return `The app is installed on ${device}, but ${device} is locked: it has a screen lock (PIN, pattern or password) nobody entered since it started, and until then Android starts no app. Unlock ${device} in its window and run the test again. To avoid this, remove its screen lock (Settings ▸ Security ▸ Screen lock ▸ None).`
}
