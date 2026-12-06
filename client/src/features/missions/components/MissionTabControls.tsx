import { useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PRIMARY_PANE, useMissionPaneId, useMissionSplitViews } from '../context/MissionSplitViewsContext'

/** A pane's slot in its tab (MissionSplitLayout's tabs render one for the selected tab). */
export const tabControlsSelector = (paneId: string) => `[data-tab-controls="${CSS.escape(paneId)}"]`

/**
 * A pane's own controls (split layout, close, ⋮). Where they render is the only
 * thing the layout changes: in their pane's header normally, beside the title in
 * the pane's tab while the panes show as tabs. They stay mounted in the pane (its
 * mission, its menus, its state), so leaving the tabs puts them back as they were.
 */
export function MissionTabControls({ children }: { children: ReactNode }) {
  const { tabbed, focusedId } = useMissionSplitViews()
  const paneId = useMissionPaneId() ?? PRIMARY_PANE
  const [slot, setSlot] = useState<Element | null>(null)
  useLayoutEffect(() => {
    setSlot(tabbed ? document.querySelector(tabControlsSelector(paneId)) : null)
  }, [tabbed, focusedId, paneId])
  if (!tabbed) return <>{children}</>
  return slot ? createPortal(children, slot) : null
}

/** Whether this pane's header row is folded into its tab. */
export function useMissionPaneTabbed(): boolean {
  return useMissionSplitViews().tabbed
}
