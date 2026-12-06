/**
 * App-level tools the title bar opens: the live board, all-projects analytics,
 * the docs, the mobile companion and settings. The title bar sits outside the
 * desktop shell that owns them, so it asks through a window event (same idea as
 * `live-board-events` and `inbox-events`); the shell listens and opens the tool.
 */
export const SHELL_TOOLS = ['live-board', 'analytics', 'docs', 'companion', 'settings'] as const
export type ShellTool = (typeof SHELL_TOOLS)[number]

export const OPEN_SHELL_TOOL_EVENT = 'specrails:open-shell-tool'

export function requestOpenShellTool(tool: ShellTool): void {
  try {
    window.dispatchEvent(new CustomEvent<ShellTool>(OPEN_SHELL_TOOL_EVENT, { detail: tool }))
  } catch {
    // non-DOM environment: nothing to open
  }
}

/** Calls `open` with each requested tool until the returned cleanup runs. */
export function onOpenShellTool(open: (tool: ShellTool) => void): () => void {
  const listener = (event: Event) => {
    const tool = (event as CustomEvent<unknown>).detail
    if (typeof tool === 'string' && (SHELL_TOOLS as readonly string[]).includes(tool)) open(tool as ShellTool)
  }
  window.addEventListener(OPEN_SHELL_TOOL_EVENT, listener)
  return () => window.removeEventListener(OPEN_SHELL_TOOL_EVENT, listener)
}
