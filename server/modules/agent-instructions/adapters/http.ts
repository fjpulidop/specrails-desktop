import type { Request, Response, Router } from 'express'
import { AGENT_INSTRUCTIONS_MAX, AgentInstructionsValidationError, normalizeAgentInstructions, resolveAgentInstructions } from '../domain'
import type { AgentInstructionsStore } from './file-store'

/** Ports the composition binds per request (project-scoped, no global state). */
export interface AgentInstructionsHttpPorts {
  store: AgentInstructionsStore
  /** The app-wide instructions (Settings ▸ AI providers ▸ Mission agent). */
  readGlobal: () => string
  /** A committed change (broadcast to open settings screens). */
  onChanged?: (view: AgentInstructionsView) => void
}

export interface AgentInstructionsView {
  /** The project's own text ('' = inherits the app-wide instructions). */
  instructions: string
  updatedAt: string | null
  /** Where the file lives (outside every repository). */
  file: string
  max: number
  /** The app-wide text, so the screen can show what is inherited. */
  global: string
  /** What the agent follows in this project now. */
  effective: 'project' | 'app' | 'none'
}

export function agentInstructionsView(ports: AgentInstructionsHttpPorts): AgentInstructionsView {
  const stored = ports.store.read()
  const global = ports.readGlobal()
  return {
    instructions: stored.text,
    updatedAt: stored.updatedAt,
    file: ports.store.file,
    max: AGENT_INSTRUCTIONS_MAX,
    global,
    effective: resolveAgentInstructions(stored.text, global).source,
  }
}

/**
 * Per-project agent instructions:
 *  - `GET /:projectId/agent-instructions` — the project's text, the inherited app-wide text and the effective source.
 *  - `PUT /:projectId/agent-instructions` — `{ instructions }`; '' removes them (the project inherits again).
 * The next agent turn of the project reads the change; no session restart.
 */
export function registerAgentInstructionsHttp(router: Router, portsFor: (req: Request) => AgentInstructionsHttpPorts): void {
  router.get('/:projectId/agent-instructions', (req: Request, res: Response) => {
    try {
      res.json(agentInstructionsView(portsFor(req)))
    } catch (error) {
      console.error('[agent-instructions] read failed:', error)
      res.status(500).json({ error: 'agent_instructions_read_failed' })
    }
  })

  router.put('/:projectId/agent-instructions', (req: Request, res: Response) => {
    let text: string
    try {
      text = normalizeAgentInstructions((req.body ?? {}).instructions)
    } catch (error) {
      if (error instanceof AgentInstructionsValidationError) { res.status(400).json({ error: error.code, message: error.message }); return }
      throw error
    }
    try {
      const ports = portsFor(req)
      ports.store.write(text)
      const view = agentInstructionsView(ports)
      ports.onChanged?.(view)
      res.json(view)
    } catch (error) {
      console.error('[agent-instructions] write failed:', error)
      res.status(500).json({ error: 'agent_instructions_write_failed' })
    }
  })
}
