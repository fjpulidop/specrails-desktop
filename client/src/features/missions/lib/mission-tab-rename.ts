/**
 * "Rename" while the panes show as tabs: the pane's menu asks its tab to edit
 * the name in place (the tab owns the name then, the header row is folded away).
 */
export const TAB_RENAME_EVENT = 'specrails:mission-tab-rename'

export function requestTabRename(paneId: string): void {
  window.dispatchEvent(new CustomEvent<string>(TAB_RENAME_EVENT, { detail: paneId }))
}
