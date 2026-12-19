import { describe, expect, it } from 'vitest'
import { getGlobalRouteModeTransition, isPluginsPath } from '../global-route-mode-transition'

describe('global route mode transitions', () => {
  it('knows the Plugins route tree', () => {
    expect(isPluginsPath('/plugins')).toBe(true)
    expect(isPluginsPath('/plugins/x')).toBe(true)
    expect(isPluginsPath('/docs')).toBe(false)
    expect(isPluginsPath('/')).toBe(false)
  })

  it('opens Plugins as a modal and preserves the mission when entering Mission mode from Board', () => {
    expect(getGlobalRouteModeTransition({ uiMode: 'agent', pathname: '/plugins', pluginsOpen: false })).toEqual({ kind: 'modalize', backgroundPath: '/' })
  })

  it('routes the mission modal back into the Board page when returning to Board mode', () => {
    expect(getGlobalRouteModeTransition({ uiMode: 'kanban', pathname: '/', pluginsOpen: true })).toEqual({ kind: 'route', path: '/plugins' })
  })

  it('does not transform unrelated routes or the Board page itself', () => {
    expect(getGlobalRouteModeTransition({ uiMode: 'agent', pathname: '/', pluginsOpen: false })).toBeNull()
    expect(getGlobalRouteModeTransition({ uiMode: 'agent', pathname: '/docs', pluginsOpen: false })).toBeNull()
    expect(getGlobalRouteModeTransition({ uiMode: 'kanban', pathname: '/plugins', pluginsOpen: false })).toBeNull()
  })

  it('a route that no longer exists is not a modal surface', () => {
    expect(getGlobalRouteModeTransition({ uiMode: 'agent', pathname: '/loops', pluginsOpen: false })).toBeNull()
    expect(getGlobalRouteModeTransition({ uiMode: 'agent', pathname: '/review/abc', pluginsOpen: false })).toBeNull()
  })
})
