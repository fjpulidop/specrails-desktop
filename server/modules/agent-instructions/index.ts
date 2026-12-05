// Public API of the agent-instructions module (per-project agent instructions).
export {
  AGENT_INSTRUCTIONS_MAX,
  AgentInstructionsValidationError,
  normalizeAgentInstructions,
  resolveAgentInstructions,
  type AgentInstructionsSource,
  type EffectiveAgentInstructions,
} from './domain'
