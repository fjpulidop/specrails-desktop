import { useTerminals, useProjectTerminals } from '../features/terminals/context/TerminalsContext'
import { PanelChevronButton } from '../features/terminals/components/terminal/PanelChevronButton'

interface TerminalPanelStatusToggleProps {
  /** Whether the terminal panel feature is enabled. */
  enabled: boolean
  projectId: string | null
}

/**
 * The single StatusBar toggle for the bottom terminal panel. It renders in every
 * panel visibility so the pointer can open and close the panel repeatedly
 * without moving; collapsing only hides the panel and never kills a PTY.
 */
export function TerminalPanelStatusToggle({ enabled, projectId }: TerminalPanelStatusToggleProps) {
  const terminals = useTerminals()
  const { visibility } = useProjectTerminals(projectId)
  if (!enabled || !projectId) return null
  const isOpen = visibility !== 'hidden'
  return (
    <PanelChevronButton
      isOpen={isOpen}
      // The status bar's icons share the title bar's size: 28 × 24 with a 16 px icon.
      className="mr-0 h-6 w-7 rounded hover:bg-muted/50"
      onClick={() => terminals.setVisibility(projectId, isOpen ? 'hidden' : 'restored')}
    />
  )
}
