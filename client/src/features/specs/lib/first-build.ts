// Whether the person has built something already, with the agent or left alone. Until then the card says how the two
// differ. Of this computer, and kept out of React: every card there is follows it.

const KEY = 'specrails-desktop:has-built'
const listeners = new Set<() => void>()

export const firstBuild = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  isPending(): boolean {
    // Where nothing can be kept, it would be told every time.
    try { return localStorage.getItem(KEY) === null } catch { return false }
  },
  done(): void {
    if (!firstBuild.isPending()) return
    try { localStorage.setItem(KEY, '1') } catch { return }
    for (const listener of [...listeners]) listener()
  },
}
