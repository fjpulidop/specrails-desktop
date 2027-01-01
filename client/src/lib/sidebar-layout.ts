/**
 * Which docked sidebars the main window mounts for a given mode + route. The
 * App shell and the title bar's sidebar buttons share this so a button never
 * toggles a sidebar that is not on screen.
 */

function isProjectSettingsRoute(pathname: string): boolean {
  return pathname === '/settings' || pathname === '/settings/'
}

/** A route that takes over the centre. Docs and Scheduled are global in both modes. */
export function isGlobalRoute(pathname: string, uiMode: string): boolean {
  if (pathname.startsWith('/docs') || pathname.startsWith('/schedule')) return true
  // Project settings are a route; in Mission mode it replaces the mission surface (no modal twin).
  return uiMode === 'agent' && isProjectSettingsRoute(pathname)
}

/** Project Settings keeps the current mode's sidebar while replacing the centre.
 *  Other routes that take over the centre hide the sidebar. */
export function hasRightSidebar(opts: { uiMode: string; pathname: string; hasActiveProject: boolean }): boolean {
  if (isProjectSettingsRoute(opts.pathname)) return opts.hasActiveProject
  if (isGlobalRoute(opts.pathname, opts.uiMode)) return false
  return opts.uiMode === 'agent' || opts.hasActiveProject
}
