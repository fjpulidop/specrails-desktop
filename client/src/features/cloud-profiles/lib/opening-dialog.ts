/**
 * Which profile the dialog that opens it whole is about, in this window; null while it is closed. It is asked for from
 * the sidebar and from the middle of the window, which change under it as the projects arrive: the title bar shows it.
 */
let shown: string | null = null
const listeners = new Set<() => void>()
const show = (profileId: string | null): void => { shown = profileId; for (const listener of listeners) listener() }

export const openingDialog = {
  get: (): string | null => shown,
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } },
  show,
  close: (): void => show(null),
}
