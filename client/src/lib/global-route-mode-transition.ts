type UiSurfaceMode = 'kanban' | 'agent'

/**
 * Plugins is a routed page in Board mode and a modal over the mission in
 * Mission mode. Switching the mode with it open keeps it open in the other
 * form: the route becomes the modal, the modal becomes the route.
 */
type GlobalRouteModeTransition =
  | { kind: 'modalize'; backgroundPath: '/' }
  | { kind: 'route'; path: string }

export function isPluginsPath(pathname: string): boolean {
  return pathname.startsWith('/plugins')
}

export function getGlobalRouteModeTransition({
  uiMode,
  pathname,
  pluginsOpen,
}: {
  uiMode: UiSurfaceMode
  pathname: string
  pluginsOpen: boolean
}): GlobalRouteModeTransition | null {
  if (uiMode === 'agent') return isPluginsPath(pathname) ? { kind: 'modalize', backgroundPath: '/' } : null
  return pluginsOpen ? { kind: 'route', path: '/plugins' } : null
}
