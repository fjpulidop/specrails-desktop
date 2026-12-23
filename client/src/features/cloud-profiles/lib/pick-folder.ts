import { isTauri } from '../../../lib/tauri-shell'

/** The system's folder picker exists only in the app; in a browser the path is typed. */
export const canPickFolder = isTauri

/** Null when the person closes it without choosing. Throws when it does not open: each window needs the permission. */
export async function pickFolder(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const folder = await open({ directory: true, multiple: false })
  return typeof folder === 'string' ? folder : null
}
