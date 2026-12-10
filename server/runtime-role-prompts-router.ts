import type { Router } from 'express'
import {
  AgentRuntimeConfigError, ROLE_PROMPT_MAX_CHARS, ROLE_PROMPT_REPLACEMENT_MIN_CHARS, describeRoleDefinitions, effectiveRuntimeRolePrompts,
  loadRuntimeRoleOverrides, saveRuntimeRoleOverrides, type RoleDefinitionFacts, type RuntimePromptRole, type RuntimeRolePromptOverrides,
} from './modules/agent-runtime/runtime/agent-runtime-settings'
import { loadCoreAgentRuntime as loadPromptRuntime } from './modules/agent-runtime/runtime/agent-runtime-loader'

/**
 * The global role definitions as a launch would resolve them: Core's built-in text per role, the
 * stored override (`mode` says whether it is added to the built-in text or replaces it) and, per
 * role, the source and hash of the effective definition. A project or loop text can still stand
 * in for a role at launch; the run records what it really received.
 */
function payload(defaults: Partial<Record<RuntimePromptRole, string>>, overrides: RuntimeRolePromptOverrides): {
  defaults: Partial<Record<RuntimePromptRole, string>>; overrides: RuntimeRolePromptOverrides; effective: RoleDefinitionFacts
  limits: { maxChars: number; replacementMinChars: number }
} {
  const effective = describeRoleDefinitions({ definitions: effectiveRuntimeRolePrompts(defaults, overrides), defaults, overrides, ownSource: () => 'project' })
  return { defaults, overrides, effective, limits: { maxChars: ROLE_PROMPT_MAX_CHARS, replacementMinChars: ROLE_PROMPT_REPLACEMENT_MIN_CHARS } }
}

export function registerRuntimeRolePromptRoutes(router: Router): void {
  router.get('/runtime-role-prompts', async (_req, res) => {
    try {
      const defaults = (await loadPromptRuntime()).rolePromptDefaults()
      res.json(payload(defaults, loadRuntimeRoleOverrides()))
    } catch (error) { res.status(422).json({ message: (error as Error).message }) }
  })
  // Each override is text (an addition to the built-in definition) or { mode: 'append' | 'replace', text }.
  router.put('/runtime-role-prompts', async (req, res) => {
    try {
      const defaults = (await loadPromptRuntime()).rolePromptDefaults()
      res.json(payload(defaults, saveRuntimeRoleOverrides(req.body.overrides, defaults)))
    } catch (error) { res.status(error instanceof AgentRuntimeConfigError ? 400 : 500).json({ message: (error as Error).message }) }
  })

}
