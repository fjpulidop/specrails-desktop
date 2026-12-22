/** The demo's project and its one repository, as every scene shows them. */
import type { SpecRules } from '../../features/specs/lib/spec-record'
import type { DesktopProject } from '../../hooks/useDesktop'

export const DEMO_PROJECT: DesktopProject = {
  id: 'demo-project-001',
  slug: 'my-saas-app',
  name: 'my-saas-app',
  path: '/Users/demo/code/my-saas-app',
  db_path: '/Users/demo/.specrails/projects/my-saas-app/jobs.sqlite',
  provider: 'claude',
  added_at: '2026-04-08T10:00:00Z',
  last_seen_at: '2026-04-17T12:00:00Z',
}

/** The id the app gives the main repository of a project that lists none (`project-repositories.ts`). */
export const DEMO_REPOSITORY = { id: `primary-${DEMO_PROJECT.id}`, name: DEMO_PROJECT.name, path: DEMO_PROJECT.path }

/** The rules its Specs are built under. */
export const demoSpecRules: SpecRules = {
  machine: { strict: true, allow: [] },
  keepTheBar: true,
  budget: { minutes: 240, spendUsd: 5 },
  personOnly: { provided: [] },
  noProgress: { warnAt: 3, stopAt: 6 },
  specrailsFailure: { retries: 1 },
}
