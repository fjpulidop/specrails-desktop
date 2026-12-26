// Shared helpers and the deps contract for the project-router domain modules.
// Extracted verbatim from project-router.ts when that monolith was split into
// per-domain register functions. Behaviour-preserving — same exports, same code.

import type { Request, Router } from 'express'
import type { ProjectRegistry, ProjectContext } from './project-registry'
import type { Exec } from './modules/delivery/runtime/pr-publisher'

/** Shared dependencies handed to every domain register function. */
export interface ProjectRoutesDeps {
  router: Router
  registry: ProjectRegistry
  ctx: (req: Request) => ProjectContext
  /** Injectable command runner for git/gh route helpers; production uses defaults. */
  exec?: Exec
  /** Resolve the per-project ticket-store path for a request (cross-domain). */
  ticketPath: (req: Request) => string
}

/** What a request brings, or nothing when it is not a form. */
export const bodyOf = (req: Request): Record<string, unknown> => req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {}

const TERMINAL_PANEL_ENABLED = process.env.SPECRAILS_TERMINAL_PANEL !== 'false'

/**
 * Fold an `acceptanceCriteria` array into a ticket description body, writing
 * (or replacing) a `## Acceptance Criteria` section.
 *
 * - `criteria.length > 0` → append/replace the section with one `- bullet` per item
 * - `criteria.length === 0` → strip any existing `## Acceptance Criteria` section
 *
 * The match is case-insensitive on the heading text but requires `##` exactly
 * to avoid matching other heading levels.
 */
export function formatDescriptionWithCriteria(body: string, criteria: string[]): string {
  const sectionRegex = /\n*##\s*Acceptance Criteria\s*\n[\s\S]*?(?=\n##\s|\n*$)/i
  const withoutExisting = body.replace(sectionRegex, '').replace(/\s+$/, '')
  if (criteria.length === 0) return withoutExisting
  const section = `## Acceptance Criteria\n\n${criteria.map((c) => `- ${c}`).join('\n')}`
  if (withoutExisting === '') return section
  return `${withoutExisting}\n\n${section}`
}

// Extend Express Request to carry resolved ProjectContext
declare module 'express-serve-static-core' {
  interface Request {
    projectCtx?: ProjectContext
  }
}

export { TERMINAL_PANEL_ENABLED }
