// Per-project agent instructions: pure rules (no filesystem, no SQLite).
//
// A project may hold its own instructions for the Specrails agent. When set they
// REPLACE the app-wide ones (Settings ▸ AI providers ▸ Mission agent) for that project; when
// empty the project inherits the app-wide text. The result rides after the
// operator core (mission) and after the Intent persona, never relaxing either.

/** Same bound as the app-wide instructions (MISSION_AGENT_INSTRUCTIONS_MAX in desktop-db.ts). */
export const AGENT_INSTRUCTIONS_MAX = 8000

/** Where the effective instructions of a project come from. */
export type AgentInstructionsSource = 'project' | 'app' | 'none'

export interface EffectiveAgentInstructions {
  text: string
  source: AgentInstructionsSource
}

export class AgentInstructionsValidationError extends Error {
  readonly code = 'invalid_agent_instructions'
}

/** The stored form: LF line endings, trimmed; throws on a non-string or over-long value. */
export function normalizeAgentInstructions(value: unknown): string {
  if (typeof value !== 'string') throw new AgentInstructionsValidationError('instructions must be a string')
  const text = value.replace(/\r\n?/g, '\n').trim()
  if (text.length > AGENT_INSTRUCTIONS_MAX) {
    throw new AgentInstructionsValidationError(`instructions must be at most ${AGENT_INSTRUCTIONS_MAX} characters`)
  }
  return text
}

/**
 * The instructions a project's agent follows: the project's own when set, else
 * the app-wide ones, else none. A hand-edited file over the bound is cut to it
 * so the prompt never grows past what the screen allows.
 */
export function resolveAgentInstructions(project: string | null | undefined, app: string | null | undefined): EffectiveAgentInstructions {
  const own = (project ?? '').replace(/\r\n?/g, '\n').trim()
  if (own) return { text: own.slice(0, AGENT_INSTRUCTIONS_MAX).trimEnd(), source: 'project' }
  const global = (app ?? '').trim()
  if (global) return { text: global, source: 'app' }
  return { text: '', source: 'none' }
}
