import { isTauri } from '../../../lib/tauri-shell'

/** The system's folder picker exists only in the app; in a browser the path is typed. */
export const canPickFolder = isTauri

export async function pickFolder(): Promise<string | null> {
  try {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const folder = await open({ directory: true, multiple: false })
    return typeof folder === 'string' ? folder : null
  } catch { return null /* the path can still be typed */ }
}
