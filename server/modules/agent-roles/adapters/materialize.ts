/**
 * Materialise a session's helper agents (and the Intent handoff note) into a
 * session directory as overlay-owned files: commit-excluded, never part of the
 * delivery, removed with the worktree. Effectful; never throws.
 */
import { GENERATED_DECISIONS_PATH, GENERATED_HANDOFF_PATH, GENERATED_SPEC_SYNC_PATH, writeGeneratedOverlayFiles, type GeneratedOverlayFile, type GeneratedOverlayResult } from '../../../worktree-overlay'
import { handoffTemplate, renderRoleFiles, type ResolvedAgentRoles, type SessionRoleSupport } from '../domain'

export interface MaterializeInput {
  /** The session directory (an Intent worktree). */
  dir: string
  /** The provider's helper-agent support; null = no role files (handoff note only). */
  support: SessionRoleSupport | null
  resolved: ResolvedAgentRoles | null
  /** Also seed the Intent handoff note (written once, kept by the agent). */
  handoff?: boolean
  /**
   * The scribe is on for this session: write the session's numbered decisions (rewritten whenever they
   * change) and seed the record the scribe fills at each sync. Seeding makes that record overlay-owned,
   * so what the scribe writes there never reaches a commit.
   */
  scribe?: { decisions: string }
}

export function materializeSessionRoles(input: MaterializeInput): GeneratedOverlayResult {
  const files: GeneratedOverlayFile[] = []
  let remove: string[] = []
  if (input.support && input.resolved) {
    const rendered = renderRoleFiles(input.support, input.resolved)
    files.push(...rendered.files)
    remove = rendered.remove
  }
  if (input.handoff) files.push({ rel: GENERATED_HANDOFF_PATH, content: handoffTemplate(), mode: 'create' })
  if (input.scribe) files.push({ rel: GENERATED_DECISIONS_PATH, content: input.scribe.decisions }, { rel: GENERATED_SPEC_SYNC_PATH, content: '{}\n', mode: 'create' })
  else remove = [...remove, GENERATED_DECISIONS_PATH]
  try {
    return writeGeneratedOverlayFiles(input.dir, files, remove)
  } catch (error) {
    return { written: [], removed: [], warnings: [(error as Error).message] }
  }
}
