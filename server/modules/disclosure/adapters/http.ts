import type { Router } from 'express'
import { readDisclosure, updateDisclosure } from '../application'
import { DisclosureValidationError, parseDisclosurePatch, type DisclosureBroadcast } from '../domain'
import type { DisclosureDeps } from '../ports'

/**
 * The person's interface level (progressive disclosure), on the app-level `/api` router:
 *   GET   /api/interface[?usage=1]   the setting, the baseline, which concepts show and why
 *   PATCH /api/interface             { level?, reveal?, revealed?, seeHints?, hintsSeen? }
 * A change is broadcast as `desktop.interface` so every window applies it at once.
 */
export function registerDisclosureRoutes(router: Router, deps: DisclosureDeps & { broadcast?: (msg: DisclosureBroadcast) => void }): void {
  const withUsage = (query: unknown) => (query as { usage?: unknown } | undefined)?.usage === '1'

  router.get('/interface', (req, res) => {
    try {
      res.json(readDisclosure(deps, { withUsage: withUsage(req.query) }))
    } catch (err) {
      console.error('[disclosure] read failed:', err)
      res.status(500).json({ error: 'interface_read_failed', message: 'Could not read the interface level' })
    }
  })

  router.patch('/interface', (req, res) => {
    let patch
    try {
      patch = parseDisclosurePatch(req.body)
    } catch (err) {
      if (err instanceof DisclosureValidationError) {
        res.status(400).json({ error: 'validation_failed', field: err.field, message: err.message })
        return
      }
      throw err
    }
    try {
      const state = updateDisclosure(deps, patch, { withUsage: withUsage(req.query) })
      deps.broadcast?.({ type: 'desktop.interface', state, timestamp: new Date().toISOString() })
      res.json(state)
    } catch (err) {
      console.error('[disclosure] update failed:', err)
      res.status(500).json({ error: 'interface_update_failed', message: 'Could not save the interface level' })
    }
  })
}
